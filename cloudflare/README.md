# Sogali AI — Cloudflare API Worker deployment

The full replacement Worker is supplied in this conversation as **sogali-genai-api-worker-v3.3.js**.

## Replace the Worker

1. Download/open the supplied `sogali-genai-api-worker-v3.3.js` file.
2. Open Cloudflare Dashboard → **Workers & Pages** → **genai-api** → **Edit code**.
3. Select all existing Worker code and replace it with the complete contents of that file.
4. Click **Deploy**.

## Keep these existing settings unchanged

**Secrets**
- `APP_PASSWORD`
- `OLLAMA_API_KEY`
- `TUNNEL_UPDATE_SECRET`
- `LANGSEARCH_API_KEY`

**Variable**
- `ALLOWED_ORIGIN=https://gnvamsi9automation.github.io`

**KV binding**
- `GENAI_KV` → namespace `GENAI_CONFIG`

Do not paste secret values into the Worker source or GitHub.

## What v3.3 changes

- Uses LangSearch's documented `data.webPages.value` response.
- Requests five results with a bounded source-text size.
- Stops a stalled LangSearch request after 12 seconds and returns a clear 504 JSON response.
- Returns actionable messages for invalid keys, rate limits, and provider outages.
- Keeps the existing Colab quick-tunnel registration and KV lookup.
- Preserves Ollama streaming without buffering the model response.
- Preserves Qwen's `reasoning_effort: "none"` setting.

The frontend changes are committed separately. After deploying this Worker, open Sogali AI and hard-refresh with **Ctrl + Shift + R**, then test Web Search using a new conversation.
