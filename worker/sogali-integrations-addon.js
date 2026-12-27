/*
 * SOGALI AI — integration routes for the permanent genai-api Cloudflare Worker.
 *
 * MERGE INSTRUCTIONS:
 * 1. Paste this complete helper above your existing export default in the genai-api Worker.
 * 2. At the VERY START of your existing fetch(request, env, ctx) handler, add:
 *      const addon = await handleSogaliIntegration(request, env);
 *      if (addon) return addon;
 * 3. Keep the existing /api/chat, /api/models and tunnel-registration routes unchanged.
 *
 * Required existing binding/secret: GENAI_KV (KV namespace), APP_PASSWORD.
 * Add secret: LANGSEARCH_API_KEY. Gmail credentials are intentionally on hold.
 * Gmail uses read-only scope. This is a single-workspace personal integration.
 */

function sogaliJson(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": origin || "*",
      "Access-Control-Allow-Headers": "Content-Type, X-App-Password",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Vary": "Origin"
    }
  });
}

function sogaliAllowed(request, env) {
  const allowed = (env.ALLOWED_ORIGIN || "")
    .split(",").map(x => x.trim()).filter(Boolean);
  const actual = request.headers.get("Origin") || "";
  return allowed.length === 0 || allowed.includes(actual);
}

function sogaliResponseOrigin(request, env) {
  const allowed = (env.ALLOWED_ORIGIN || "")
    .split(",").map(x => x.trim()).filter(Boolean);
  const actual = request.headers.get("Origin") || "";
  return allowed.length === 0 ? "*" : (allowed.includes(actual) ? actual : allowed[0]);
}

function sogaliPasswordOK(request, env) {
  const supplied = request.headers.get("X-App-Password") || "";
  return !!env.APP_PASSWORD && supplied === env.APP_PASSWORD;
}

async function sogaliGoogleToken(env, requestUrl, forceRefresh) {
  const saved = await env.GENAI_KV.get("SOGALI_GMAIL_TOKENS", "json");
  if (!saved || !saved.refresh_token) throw new Error("Gmail is not connected. Select Connect Gmail first.");
  if (!forceRefresh && saved.access_token && saved.expires_at && Date.now() < saved.expires_at - 60000) return saved.access_token;

  const form = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: saved.refresh_token,
    grant_type: "refresh_token"
  });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error(data.error_description || data.error || "Google token refresh failed.");
  const updated = { ...saved, access_token: data.access_token, expires_at: Date.now() + (data.expires_in || 3600) * 1000 };
  await env.GENAI_KV.put("SOGALI_GMAIL_TOKENS", JSON.stringify(updated));
  return updated.access_token;
}

async function sogaliGmailFetch(env, url) {
  let token = await sogaliGoogleToken(env, url, false);
  let response = await fetch(url, { headers: { Authorization: "Bearer " + token } });
  if (response.status === 401) {
    token = await sogaliGoogleToken(env, url, true);
    response = await fetch(url, { headers: { Authorization: "Bearer " + token } });
  }
  return response;
}

async function handleSogaliIntegration(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const origin = sogaliResponseOrigin(request, env);

  if (request.method === "OPTIONS" && ["/api/search", "/api/integrations/status", "/api/gmail/search"].includes(path)) {
    if (!sogaliAllowed(request, env)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "Content-Type, X-App-Password",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Vary": "Origin"
    }});
  }

  if (path === "/api/search" && request.method === "POST") {
    if (!sogaliAllowed(request, env)) return sogaliJson({ error: "Origin not allowed." }, 403, origin);
    if (!sogaliPasswordOK(request, env)) return sogaliJson({ error: "Unauthorized." }, 401, origin);
    if (!env.LANGSEARCH_API_KEY) return sogaliJson({ error: "Web search is not configured. Add LANGSEARCH_API_KEY to the genai-api Worker secrets." }, 503, origin);
    let body = {};
    try { body = await request.json(); } catch { return sogaliJson({ error: "Invalid JSON body." }, 400, origin); }
    const q = String(body.q || "").trim().slice(0, 600);
    if (!q) return sogaliJson({ error: "Enter a search query." }, 400, origin);
    const requestBody = {
      query: q,
      count: Math.min(10, Math.max(1, Number(body.count) || 8)),
      contents: { text: { maxCharacters: 2500 } },
      freshness: body.freshness || "noLimit"
    };
    let result;
    try {
      result = await fetch("https://api.langsearch.com/v1/web-search", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + env.LANGSEARCH_API_KEY,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(requestBody)
      });
    } catch (error) {
      return sogaliJson({ error: "LangSearch connection failed: " + (error?.message || "Network error"), provider: "LangSearch" }, 502, origin);
    }
    let data = {};
    try { data = await result.json(); } catch {}
    if (!result.ok || String(data.code || "200") !== "200") {
      const detail = data.message || data.error || ("HTTP " + result.status);
      return sogaliJson({ error: "LangSearch API (" + result.status + "): " + detail, provider: "LangSearch", providerStatus: result.status, log_id: data.log_id || null }, result.ok ? 502 : result.status, origin);
    }
    const pages = data.data?.webPages?.value || [];
    const normalized = pages.map(item => ({
      title: item.name || item.title || "Web result",
      url: item.url || "",
      description: item.text || item.snippet || "",
      published: item.datePublished || null
    })).filter(item => /^https?:\/\//i.test(item.url));
    return sogaliJson({ web: { results: normalized }, query: { original: q }, provider: "LangSearch", usage: data.usage || null }, 200, origin);
  }

  if (path === "/auth/google" && request.method === "GET") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GENAI_KV) {
      return new Response("Gmail OAuth is not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET secrets and the GENAI_KV binding.", { status: 503 });
    }
    const state = crypto.randomUUID();
    await env.GENAI_KV.put("SOGALI_GMAIL_OAUTH_STATE", state, { expirationTtl: 600 });
    const redirectUri = url.origin + "/auth/google/callback";
    const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    google.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    google.searchParams.set("redirect_uri", redirectUri);
    google.searchParams.set("response_type", "code");
    google.searchParams.set("scope", "https://www.googleapis.com/auth/gmail.readonly");
    google.searchParams.set("access_type", "offline");
    google.searchParams.set("prompt", "consent");
    google.searchParams.set("include_granted_scopes", "true");
    google.searchParams.set("state", state);
    return Response.redirect(google.toString(), 302);
  }

  if (path === "/auth/google/callback" && request.method === "GET") {
    const state = url.searchParams.get("state") || "";
    const savedState = await env.GENAI_KV.get("SOGALI_GMAIL_OAUTH_STATE");
    await env.GENAI_KV.delete("SOGALI_GMAIL_OAUTH_STATE");
    if (!state || !savedState || state !== savedState) return new Response("Invalid or expired Google OAuth state. Return to Sogali AI and connect again.", { status: 400 });
    if (url.searchParams.get("error")) return new Response("Google authorisation was cancelled or denied: " + url.searchParams.get("error"), { status: 400 });
    const code = url.searchParams.get("code");
    if (!code) return new Response("Google did not return an authorisation code.", { status: 400 });
    const redirectUri = url.origin + "/auth/google/callback";
    const form = new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: "authorization_code"
    });
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.refresh_token) {
      return new Response("Google token exchange failed: " + (tokens.error_description || tokens.error || "No refresh token returned. Revoke the app's access in Google Account settings and connect again."), { status: 400 });
    }
    await env.GENAI_KV.put("SOGALI_GMAIL_TOKENS", JSON.stringify({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: Date.now() + (tokens.expires_in || 3600) * 1000,
      scope: tokens.scope || "https://www.googleapis.com/auth/gmail.readonly",
      connected_at: new Date().toISOString()
    }));
    return Response.redirect((env.ALLOWED_ORIGIN || "https://gnvamsi9automation.github.io") + "/GenAI/?gmail=connected", 302);
  }

  if (path === "/api/integrations/status" && request.method === "GET") {
    if (!sogaliAllowed(request, env)) return sogaliJson({ error: "Origin not allowed." }, 403, origin);
    if (!sogaliPasswordOK(request, env)) return sogaliJson({ error: "Unauthorized." }, 401, origin);
    const tokens = await env.GENAI_KV.get("SOGALI_GMAIL_TOKENS", "json");
    return sogaliJson({ gmail: { connected: !!(tokens && tokens.refresh_token), scope: tokens?.scope || null } }, 200, origin);
  }

  if (path === "/api/gmail/search" && request.method === "GET") {
    if (!sogaliAllowed(request, env)) return sogaliJson({ error: "Origin not allowed." }, 403, origin);
    if (!sogaliPasswordOK(request, env)) return sogaliJson({ error: "Unauthorized." }, 401, origin);
    const q = (url.searchParams.get("q") || "newer_than:30d").slice(0, 400);
    const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
    listUrl.searchParams.set("q", q);
    listUrl.searchParams.set("maxResults", "10");
    const listResponse = await sogaliGmailFetch(env, listUrl.toString());
    const listData = await listResponse.json();
    if (!listResponse.ok) return sogaliJson({ error: listData.error?.message || "Gmail search failed." }, listResponse.status, origin);
    const messages = await Promise.all((listData.messages || []).slice(0, 10).map(async item => {
      const detailUrl = "https://gmail.googleapis.com/gmail/v1/users/me/messages/" + encodeURIComponent(item.id) + "?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date";
      const response = await sogaliGmailFetch(env, detailUrl);
      const detail = await response.json();
      const headers = detail.payload?.headers || [];
      const get = name => headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || "";
      return { id: item.id, threadId: item.threadId, subject: get("Subject"), from: get("From"), date: get("Date"), snippet: detail.snippet || "" };
    }));
    return sogaliJson({ messages, resultSizeEstimate: listData.resultSizeEstimate || 0 }, 200, origin);
  }

  return null;
}
