/*
 * SOGALI AI — complete genai-api Cloudflare Worker.
 * Secrets: APP_PASSWORD, OLLAMA_API_KEY, TUNNEL_UPDATE_SECRET, LANGSEARCH_API_KEY
 * Variable: ALLOWED_ORIGIN = https://gnvamsi9automation.github.io
 * KV binding: GENAI_KV -> GENAI_CONFIG
 * Gmail/app connections are intentionally on hold.
 */

/*
 * Sogali AI LangSearch route for the genai-api Cloudflare Worker.
 * Keep this file above export default in the Cloudflare Worker editor.
 * Required secrets: APP_PASSWORD, LANGSEARCH_API_KEY.
 * Required variable: ALLOWED_ORIGIN (comma-separated exact origins).
 */
function sogaliAllowedOrigins(env) {
  return (env.ALLOWED_ORIGIN || "")
    .split(",").map(value => value.trim()).filter(Boolean);
}
function sogaliCorsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-App-Password",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function sogaliJson(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...sogaliCorsHeaders(origin),
      "Cache-Control": "no-store"
    }
  });
}
async function handleSogaliIntegration(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/search") return null;

  const origins = sogaliAllowedOrigins(env);
  const requestOrigin = request.headers.get("Origin") || "";
  const originAllowed = origins.length > 0 && origins.includes(requestOrigin);

  if (request.method === "OPTIONS") {
    if (!originAllowed) return new Response("Origin not allowed", { status: 403 });
    return new Response(null, { status: 204, headers: sogaliCorsHeaders(requestOrigin) });
  }
  if (request.method !== "POST") {
    return sogaliJson({ error: "Method not allowed" }, 405, originAllowed ? requestOrigin : "null");
  }
  if (!originAllowed) return new Response("Origin not allowed", { status: 403 });
  if (!env.APP_PASSWORD || request.headers.get("X-App-Password") !== env.APP_PASSWORD) {
    return sogaliJson({ error: "Incorrect workspace password" }, 401, requestOrigin);
  }
  if (!env.LANGSEARCH_API_KEY) {
    return sogaliJson({ error: "LANGSEARCH_API_KEY secret is missing on the genai-api Worker." }, 503, requestOrigin);
  }

  let body;
  try { body = await request.json(); }
  catch { return sogaliJson({ error: "Request body must be valid JSON." }, 400, requestOrigin); }

  const query = String(body.q || "").trim().slice(0, 600);
  if (!query) return sogaliJson({ error: "Search query is empty." }, 400, requestOrigin);

  let upstream;
  try {
    upstream = await fetch("https://api.langsearch.com/v1/web-search", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + env.LANGSEARCH_API_KEY,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify({
        query,
        count: Math.min(10, Math.max(1, Number(body.count) || 8)),
        contents: { text: { maxCharacters: 2500 } }
      })
    });
  } catch (error) {
    return sogaliJson({ error: "Could not reach LangSearch: " + (error?.message || "network error") }, 502, requestOrigin);
  }

  let data = {};
  try { data = await upstream.json(); }
  catch { return sogaliJson({ error: "LangSearch returned a non-JSON response." }, 502, requestOrigin); }

  if (!upstream.ok || (data.code !== undefined && String(data.code) !== "200")) {
    return sogaliJson({
      error: "LangSearch API error: " + (data.message || data.error || ("HTTP " + upstream.status)),
      providerStatus: upstream.status,
      log_id: data.log_id || null
    }, upstream.ok ? 502 : upstream.status, requestOrigin);
  }

  const values = data.data?.webPages?.value || [];
  const results = values.map(item => ({
    title: item.name || item.title || "Web result",
    url: item.url || "",
    description: item.snippet || item.text || item.summary || "",
    published: item.datePublished || null
  })).filter(item => /^https?:\/\//i.test(item.url));

  return sogaliJson({
    provider: "LangSearch",
    query: { original: query },
    web: { results }
  }, 200, requestOrigin);
}


const cors = origin => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-App-Password",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
});

function reply(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin), "Cache-Control": "no-store" }
  });
}

function allowedOrigins(env) {
  return (env.ALLOWED_ORIGIN || "").split(",").map(value => value.trim()).filter(Boolean);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowed = allowedOrigins(env);
    const originOK = allowed.includes(origin);

    const addon = await handleSogaliIntegration(request, env);
    if (addon) return addon;

    // Colab tunnel registration (server-to-server).
    if (url.pathname === "/internal/register-tunnel") {
      if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405, originOK ? origin : "null");
      if (!env.TUNNEL_UPDATE_SECRET || request.headers.get("Authorization") !== "Bearer " + env.TUNNEL_UPDATE_SECRET)
        return reply({ error: "Unauthorized" }, 401, originOK ? origin : "null");
      try {
        const data = await request.json();
        const baseUrl = String(data.baseUrl || "").replace(/\/+$/, "");
        if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(baseUrl))
          return reply({ error: "Invalid tunnel URL" }, 400, originOK ? origin : "null");
        await env.GENAI_KV.put("UPSTREAM_BASE_URL", baseUrl);
        await env.GENAI_KV.put("TUNNEL_UPDATED_AT", new Date().toISOString());
        return reply({ success: true, message: "Tunnel URL registered" }, 200, originOK ? origin : "null");
      } catch {
        return reply({ error: "Invalid registration request" }, 400, originOK ? origin : "null");
      }
    }

    if (request.method === "OPTIONS") {
      if (!originOK) return new Response("Origin not allowed", { status: 403 });
      return new Response(null, { status: 204, headers: cors(origin) });
    }
    if (!originOK) return new Response("Origin not allowed", { status: 403 });

    if (url.pathname !== "/api/chat" && url.pathname !== "/api/models")
      return reply({ error: "Not found" }, 404, origin);
    if ((url.pathname === "/api/chat" && request.method !== "POST") ||
        (url.pathname === "/api/models" && request.method !== "GET"))
      return reply({ error: "Method not allowed" }, 405, origin);
    if (!env.APP_PASSWORD || request.headers.get("X-App-Password") !== env.APP_PASSWORD)
      return reply({ error: "Incorrect workspace password" }, 401, origin);
    if (!env.OLLAMA_API_KEY)
      return reply({ error: "OLLAMA_API_KEY secret is not configured" }, 500, origin);
    if (!env.GENAI_KV)
      return reply({ error: "GENAI_KV binding is not configured" }, 500, origin);

    const upstream = await env.GENAI_KV.get("UPSTREAM_BASE_URL");
    if (!upstream) return reply({ error: "Colab is offline or tunnel is not registered yet" }, 503, origin);
    const target = upstream.replace(/\/$/, "") +
      (url.pathname === "/api/chat" ? "/v1/chat/completions" : "/v1/models");

    try {
      const response = await fetch(target, {
        method: request.method,
        headers: { "Authorization": "Bearer " + env.OLLAMA_API_KEY, "Content-Type": "application/json" },
        body: request.method === "POST" ? await request.text() : undefined
      });
      return new Response(response.body, {
        status: response.status,
        headers: { "Content-Type": response.headers.get("Content-Type") || "application/json", ...cors(origin), "Cache-Control": "no-store" }
      });
    } catch {
      return reply({ error: "Cannot reach Colab. Restart your Colab session and wait for tunnel registration." }, 502, origin);
    }
  }
};
