/*
 * Sogali AI — LangSearch route patch
 * Add this function at top level in the genai-api Cloudflare Worker.
 * Then route POST /api/search to handleLangSearch(request, env, origin).
 *
 * Required Worker secret: LANGSEARCH_API_KEY
 * Keep your existing APP_PASSWORD check and ALLOWED_ORIGIN CORS guard
 * before this handler is reached.
 */
async function handleLangSearch(request, env, origin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-App-Password",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  };
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers });

  if (request.method !== "POST") {
    return json({ error: "Method not allowed. Use POST." }, 405);
  }
  if (!env.LANGSEARCH_API_KEY) {
    return json({ error: "LANGSEARCH_API_KEY is not configured in Worker Secrets." }, 500);
  }

  let input;
  try {
    input = await request.json();
  } catch {
    return json({ error: "Invalid JSON request body." }, 400);
  }

  const query = String(input?.q || input?.query || "").trim().slice(0, 500);
  if (!query) return json({ error: "A search query is required." }, 400);

  const requestedCount = Number(input?.count || 5);
  const count = Number.isFinite(requestedCount)
    ? Math.max(1, Math.min(5, Math.floor(requestedCount)))
    : 5;

  // Bound the upstream request so a slow search provider cannot hold the
  // Worker request open until Cloudflare returns an HTTP 524.
  const controller = new AbortController();
  const timeoutMs = 18000;
  const timer = setTimeout(() => controller.abort("LangSearch timeout"), timeoutMs);

  try {
    const upstream = await fetch("https://api.langsearch.com/v1/web-search", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + env.LANGSEARCH_API_KEY,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify({
        query,
        count,
        freshness: input?.freshness || "noLimit",
        contents: { text: { maxCharacters: 650 } }
      }),
      signal: controller.signal
    });

    const raw = await upstream.text();
    let payload;
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      return json({
        error: "LangSearch returned a non-JSON response.",
        upstream_status: upstream.status
      }, 502);
    }

    if (!upstream.ok || (payload?.code && String(payload.code) !== "200")) {
      return json({
        error: payload?.message || payload?.error || "LangSearch request failed.",
        upstream_status: upstream.status,
        provider_code: payload?.code || null
      }, 502);
    }

    const pages = Array.isArray(payload?.data?.webPages?.value)
      ? payload.data.webPages.value
      : [];

    // Return a compact, stable schema for the Sogali frontend.
    const results = pages.map(page => ({
      title: String(page?.name || page?.title || "Web result").slice(0, 180),
      url: String(page?.url || ""),
      description: String(
        page?.snippet ||
        page?.text ||
        (Array.isArray(page?.highlights) ? page.highlights.join(" ") : "")
      ).replace(/\\s+/g, " ").slice(0, 650),
      datePublished: page?.datePublished || null
    })).filter(page => /^https?:\\/\\//i.test(page.url));

    return json({
      provider: "LangSearch",
      results,
      result_count: results.length,
      usage: payload?.usage || null
    });
  } catch (error) {
    if (controller.signal.aborted) {
      return json({
        error: "LangSearch timed out after 18 seconds. The chat can continue without live web results.",
        code: "SEARCH_TIMEOUT"
      }, 504);
    }
    return json({
      error: "Could not reach LangSearch. Check the provider status and Worker network logs.",
      code: "SEARCH_UPSTREAM_ERROR"
    }, 502);
  } finally {
    clearTimeout(timer);
  }
}

/*
 * Route integration — put this inside the existing fetch() handler AFTER:
 *   - the OPTIONS/CORS handling,
 *   - the existing ALLOWED_ORIGIN validation,
 *   - the existing APP_PASSWORD validation,
 * and after creating: const url = new URL(request.url);
 *
 * Replace any older /api/search branch with this single line:
 *
 * if (url.pathname === "/api/search") {
 *   return handleLangSearch(request, env, origin);
 * }
 *
 * Do not remove or replace the existing /api/chat, /api/models,
 * /internal/register-tunnel, GENAI_KV or Ollama proxy logic.
 */
