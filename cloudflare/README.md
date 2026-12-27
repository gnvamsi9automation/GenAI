# Sogali AI — Cloudflare API search fix

The frontend is deployed from GitHub Pages. The `genai-api` Worker is managed manually in Cloudflare, so a GitHub commit does **not** deploy that Worker.

## One-time Cloudflare deployment

1. Open Cloudflare Dashboard → **Workers & Pages** → **genai-api** → **Edit code**.
2. Open [genai-api-search-route.js](./genai-api-search-route.js). Copy the complete `handleLangSearch` function (from `async function handleLangSearch` through its closing brace) into the Worker source at top level, outside `fetch()`.
3. Inside the existing Worker `fetch(request, env)` handler, keep its current CORS, origin and APP_PASSWORD checks. After `const url = new URL(request.url);`, add this route before the chat/catch-all route:

   ```js
   if (url.pathname === "/api/search") {
     return handleLangSearch(request, env, origin);
   }
   ```

4. Replace any older `/api/search` branch so there is only one route for that path. Do not remove or replace `/api/chat`, `/api/models`, `/internal/register-tunnel`, the `GENAI_KV` binding, or the Ollama proxy.
5. Confirm **Settings → Variables and Secrets** still contains the secret `LANGSEARCH_API_KEY`. Do not put the key in GitHub or frontend code.
6. Click **Deploy**.

The route calls the official LangSearch endpoint, caps requests at five results, requests compact source text, and enforces an 18-second upstream timeout. It returns a consistent `results` array the frontend can read.

## Frontend changes already committed

The frontend recognises LangSearch's `data.webPages.value` response format, shows live search/answer progress, limits context, and continues with a visible warning if live search is unavailable instead of leaving the chat waiting for a Cloudflare timeout.

After GitHub Pages publishes the frontend, open Sogali AI and press **Ctrl + Shift + R**. Then deploy the Worker patch above and test Web Search with a fresh chat.
