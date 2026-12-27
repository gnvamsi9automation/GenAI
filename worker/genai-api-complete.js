
/*
=========================================================
 SOGALI AI — COMPLETE CLOUDFLARE API WORKER
=========================================================

Required Secrets:
  APP_PASSWORD
  OLLAMA_API_KEY
  TUNNEL_UPDATE_SECRET
  LANGSEARCH_API_KEY

Required Variable:
  ALLOWED_ORIGIN
  https://gnvamsi9automation.github.io

Required KV Binding:
  GENAI_KV -> GENAI_CONFIG

API:
  GET  /                  Health check
  GET  /api/models        Ollama models
  POST /api/chat          Chat completion
  POST /api/search        LangSearch web search
  POST /internal/register-tunnel
=========================================================
*/

const APP_ORIGIN = "https://gnvamsi9automation.github.io";

// -------------------------------------------------------
// COMMON HELPERS
// -------------------------------------------------------

function getAllowedOrigins(env) {
  return (env.ALLOWED_ORIGIN || "")
    .split(",")
    .map(x => x.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-App-Password",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function jsonResponse(data, status = 200, origin = "") {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };

  if (origin) {
    Object.assign(headers, corsHeaders(origin));
  }

  return new Response(JSON.stringify(data), {
    status,
    headers
  });
}

function textResponse(message, status = 403) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function isValidOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = getAllowedOrigins(env);

  return {
    origin,
    allowed: allowed.includes(origin),
    configured: allowed
  };
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// -------------------------------------------------------
// WORKSPACE AUTHENTICATION
// -------------------------------------------------------

function isAuthenticated(request, env) {
  return Boolean(
    env.APP_PASSWORD &&
    request.headers.get("X-App-Password") === env.APP_PASSWORD
  );
}

// -------------------------------------------------------
// COLAB TUNNEL REGISTRATION
// -------------------------------------------------------

async function registerTunnel(request, env) {

  if (request.method !== "POST") {
    return jsonResponse({
      error: "Method not allowed"
    }, 405);
  }

  if (!env.TUNNEL_UPDATE_SECRET) {
    return jsonResponse({
      error: "TUNNEL_UPDATE_SECRET is missing"
    }, 500);
  }

  const authorization = request.headers.get("Authorization");

  if (authorization !== "Bearer " + env.TUNNEL_UPDATE_SECRET) {
    return jsonResponse({
      error: "Unauthorized"
    }, 401);
  }

  if (!env.GENAI_KV) {
    return jsonResponse({
      error: "GENAI_KV binding is missing"
    }, 500);
  }

  const data = await readJson(request);

  if (!data || !data.baseUrl) {
    return jsonResponse({
      error: "Tunnel baseUrl is required"
    }, 400);
  }

  const baseUrl = String(data.baseUrl).replace(/\/+$/, "");

  if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(baseUrl)) {
    return jsonResponse({
      error: "Invalid Cloudflare tunnel URL"
    }, 400);
  }

  await env.GENAI_KV.put("UPSTREAM_BASE_URL", baseUrl);
  await env.GENAI_KV.put(
    "TUNNEL_UPDATED_AT",
    new Date().toISOString()
  );

  return jsonResponse({
    success: true,
    message: "Colab tunnel registered successfully"
  });
}

// -------------------------------------------------------
// OLLAMA UPSTREAM
// -------------------------------------------------------

async function getUpstream(env) {

  if (!env.GENAI_KV) {
    throw new Error("GENAI_KV binding is not configured");
  }

  const upstream = await env.GENAI_KV.get("UPSTREAM_BASE_URL");

  if (!upstream) {
    throw new Error(
      "Colab is offline or tunnel is not registered yet. Restart Colab."
    );
  }

  if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(upstream)) {
    throw new Error("Stored Colab tunnel URL is invalid");
  }

  return upstream.replace(/\/+$/, "");
}

// -------------------------------------------------------
// GET /api/models
// -------------------------------------------------------

async function getModels(request, env, origin) {

  if (request.method !== "GET") {
    return jsonResponse({
      error: "Method not allowed. Use GET."
    }, 405, origin);
  }

  if (!isAuthenticated(request, env)) {
    return jsonResponse({
      error: "Incorrect workspace password"
    }, 401, origin);
  }

  if (!env.OLLAMA_API_KEY) {
    return jsonResponse({
      error: "OLLAMA_API_KEY secret is missing"
    }, 500, origin);
  }

  try {

    const upstream = await getUpstream(env);

    const response = await fetch(
      upstream + "/v1/models",
      {
        method: "GET",
        headers: {
          "Authorization": "Bearer " + env.OLLAMA_API_KEY,
          "Accept": "application/json"
        }
      }
    );

    const body = await response.text();

    return new Response(body, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("Content-Type") ||
          "application/json",
        ...corsHeaders(origin),
        "Cache-Control": "no-store"
      }
    });

  } catch (error) {

    return jsonResponse({
      error: error.message || "Unable to retrieve models"
    }, 502, origin);
  }
}

// -------------------------------------------------------
// POST /api/chat
// -------------------------------------------------------

async function chat(request, env, origin) {

  if (request.method !== "POST") {
    return jsonResponse({
      error: "Method not allowed. Use POST."
    }, 405, origin);
  }

  if (!isAuthenticated(request, env)) {
    return jsonResponse({
      error: "Incorrect workspace password"
    }, 401, origin);
  }

  if (!env.OLLAMA_API_KEY) {
    return jsonResponse({
      error: "OLLAMA_API_KEY secret is missing"
    }, 500, origin);
  }

  const body = await readJson(request);

  if (!body || !Array.isArray(body.messages)) {
    return jsonResponse({
      error: "Invalid chat request. messages array is required."
    }, 400, origin);
  }

  try {

    const upstream = await getUpstream(env);

    const response = await fetch(
      upstream + "/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + env.OLLAMA_API_KEY,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify(body)
      }
    );

    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("Content-Type") ||
          "application/json",
        ...corsHeaders(origin),
        "Cache-Control": "no-store"
      }
    });

  } catch (error) {

    return jsonResponse({
      error: error.message || "Chat service unavailable"
    }, 502, origin);
  }
}

// -------------------------------------------------------
// POST /api/search — LANGSEARCH
// -------------------------------------------------------

async function webSearch(request, env, origin) {

  if (request.method !== "POST") {
    return jsonResponse({
      error: "Method not allowed. Use POST."
    }, 405, origin);
  }

  if (!isAuthenticated(request, env)) {
    return jsonResponse({
      error: "Incorrect workspace password"
    }, 401, origin);
  }

  if (!env.LANGSEARCH_API_KEY) {
    return jsonResponse({
      error: "LANGSEARCH_API_KEY secret is missing"
    }, 503, origin);
  }

  const body = await readJson(request);

  if (!body) {
    return jsonResponse({
      error: "Invalid JSON request"
    }, 400, origin);
  }

  const query = String(body.q || "").trim().slice(0, 600);

  if (!query) {
    return jsonResponse({
      error: "Search query is empty"
    }, 400, origin);
  }

  const count = Math.min(
    10,
    Math.max(1, Number(body.count) || 8)
  );

  try {

    const response = await fetch(
      "https://api.langsearch.com/v1/web-search",
      {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + env.LANGSEARCH_API_KEY,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          query,
          count,
          contents: {
            text: {
              maxCharacters: 2500
            }
          }
        })
      }
    );

    const data = await response.json();

    if (!response.ok ||
        (data.code !== undefined &&
         String(data.code) !== "200")) {

      return jsonResponse({
        error: data.message ||
          data.error ||
          ("LangSearch HTTP " + response.status),
        providerStatus: response.status
      }, response.ok ? 502 : response.status, origin);
    }

    const values = data.data?.webPages?.value || [];

    const results = values.map(item => ({
      title: item.name || item.title || "Web result",
      url: item.url || "",
      description:
        item.snippet || item.text || item.summary || "",
      published: item.datePublished || null
    })).filter(item => /^https?:\/\//i.test(item.url));

    return jsonResponse({
      provider: "LangSearch",
      query: {
        original: query
      },
      web: {
        results
      }
    }, 200, origin);

  } catch (error) {

    return jsonResponse({
      error: "Search provider unavailable",
      details: error.message
    }, 502, origin);
  }
}

// -------------------------------------------------------
// MAIN WORKER
// -------------------------------------------------------

export default {

  async fetch(request, env) {

    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // Public health check. Does not expose secrets.
    if (path === "/" && method === "GET") {
      return jsonResponse({
        application: "Sogali AI API",
        status: "online",
        version: "2.0",
        endpoints: [
          "/api/models",
          "/api/chat",
          "/api/search",
          "/internal/register-tunnel"
        ]
      });
    }

    // Internal server-to-server tunnel registration.
    if (path === "/internal/register-tunnel") {
      return registerTunnel(request, env);
    }

    // Only API endpoints are accepted below.
    const apiPaths = [
      "/api/models",
      "/api/chat",
      "/api/search"
    ];

    if (!apiPaths.includes(path)) {
      return jsonResponse({
        error: "Not found",
        path
      }, 404);
    }

    // Browser origin validation.
    const check = isValidOrigin(request, env);

    if (!check.allowed) {
      return jsonResponse({
        error: "Origin not allowed",
        receivedOrigin: check.origin,
        configuredOrigins: check.configured,
        hint: "Open Sogali AI through its configured GitHub Pages website."
      }, 403);
    }

    // Browser CORS preflight.
    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(check.origin)
      });
    }

    // API routing.
    if (path === "/api/models") {
      return getModels(request, env, check.origin);
    }

    if (path === "/api/chat") {
      return chat(request, env, check.origin);
    }

    if (path === "/api/search") {
      return webSearch(request, env, check.origin);
    }

    return jsonResponse({
      error: "Not found"
    }, 404, check.origin);
  }
};
