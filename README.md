# GenAI — Your Personal AI Assistant

A lightweight ChatGPT-style web interface for your own Ollama model. The static website is designed for GitHub Pages or Cloudflare Pages. A Cloudflare Worker securely forwards requests to your FastAPI/Ollama gateway.

## What is included

### Working in the browser
- Responsive chat workspace, conversation search, local chat history and dark/light appearance
- Copy response, regenerate, edit user prompt, clear conversation and export Markdown / JSON
- Drag-and-drop and picker-based attachments
- Text extraction from PDF, DOCX, PPTX, XLSX, XLS, CSV, JSON, Markdown, text and common source-code files
- Image attachments sent in OpenAI-compatible vision format (requires a vision-capable model and gateway)
- Browser voice dictation where SpeechRecognition is supported (Chrome / Edge)
- Attachment size limits: 15 MB per file; 5 MB per image; document extraction is capped to keep prompts manageable
- Conversation list has dedicated rename and delete controls; deleting the active conversation selects the next available chat
- One central submit handler prevents duplicate sends; upload errors are shown instead of silently failing
- Keyboard shortcuts and prompt starter cards
- Ollama API connection through a Cloudflare Worker
- No Ollama API key stored in browser JavaScript

### Reliability notes

- File parsing is performed in the browser using PDF.js, Mammoth, SheetJS and JSZip loaded from public CDNs. If a library cannot load, the UI reports the specific parser problem.
- PDF upload extracts selectable text only. Scanned PDFs need OCR, which is not included.
- Images are sent using OpenAI-compatible image content. Actual image understanding requires a vision-capable Ollama model and compatible gateway. Image binary data is not stored in browser chat history; attach it again after a page reload.
- Conversation history is stored in this browser only. The delete action removes a conversation from that browser's local storage.

## Current backend limitations
- The current Colab FastAPI gateway uses a fixed model and non-streaming responses. A model picker, live token streaming and reliable stop-generation require gateway changes.
- Image understanding depends on the exact Ollama model build supporting vision and the gateway accepting multimodal OpenAI message content. Text-only models cannot analyse image pixels.
- Web search, image generation, speech output, audio-file transcription, long-term vector memory / RAG, multi-user accounts and cross-device sync are not enabled by this starter backend. They need additional services, models, storage or API integrations.
- File parsing happens in the browser. Scanned PDFs need OCR, which is not included yet.
- Third-party PDF / Office parsing libraries load from public CDNs, so those file types need an internet connection.

## Architecture

Browser → Static website → Cloudflare Worker → Cloudflare Quick Tunnel → FastAPI gateway → Ollama model

The Worker protects the Ollama API key. Do not put the Ollama key in `assets/js/app.js`, HTML, or any public GitHub file.

## 1. Publish the website with GitHub Pages

1. Open your repository on GitHub.
2. Select **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**.
4. Select branch **main** and folder **/(root)**, then Save.
5. Wait a few minutes. Your website should appear at:
   `https://gnvamsi9automation.github.io/GenAI/`

If Pages does not offer the expected option, use the repository's Actions tab and configure the Pages workflow.

## 2. Create the Cloudflare Worker

1. Sign in to Cloudflare.
2. Open **Workers & Pages → Create → Worker**.
3. Name it something like `genai-proxy`.
4. Deploy the starter Worker, then choose **Edit code**.
5. Replace its code with the complete contents of `worker/index.js`.
6. Deploy.

## 3. Add Worker secrets and variables

In the Worker settings, open **Settings → Variables and Secrets**. Add:

| Name | Type | Value |
|---|---|---|
| `UPSTREAM_BASE_URL` | Variable | Your current tunnel URL, without a trailing slash |
| `ALLOWED_ORIGIN` | Variable | Your exact Pages website URL, e.g. `https://gnvamsi9automation.github.io` |
| `OLLAMA_API_KEY` | Secret | The bearer token configured in your FastAPI gateway |
| `APP_PASSWORD` | Secret | A new, strong password that you create for this website |

Save and deploy after adding them. Never commit either secret to GitHub. If you use a different Pages domain, set ALLOWED_ORIGIN to that exact origin (scheme + host, no path).

## 4. Make sure your Ollama gateway is ready

Your Colab session must be running:
- Ollama with the model you intend to use
- Your FastAPI gateway
- Cloudflare Quick Tunnel pointing to the gateway

The tunnel URL changes when a Quick Tunnel restarts. Whenever it changes, update `UPSTREAM_BASE_URL` in Worker settings and deploy/save the change. Keep the URL private where practical.

Check your gateway's `/health` endpoint and confirm the model is actually installed. A health response that simply prints a model name does not prove that model is installed; check Ollama's `/api/tags`.

## 5. Connect the website

1. Open your published website.
2. Select **Settings & connection** in the left sidebar.
3. Paste the Worker URL, e.g. `https://genai-proxy.<your-subdomain>.workers.dev`.
4. Enter the APP_PASSWORD you created in Worker secrets.
5. Select **Test connection**, then **Save settings**.
6. Start a new chat.

The workspace password is held in session storage for the current browser tab/session. The Ollama API key remains on the Worker.

## Notes and limitations

- GitHub Pages and Workers have free tiers and usage limits; they are not unlimited.
- The Colab runtime and Quick Tunnel are temporary. When Colab stops, the AI will be offline until you restart it.
- Chat history is stored in the current browser's local storage. It does not sync between devices.
- This first version uses non-streaming replies because the current FastAPI gateway is configured with `stream=False`.
- The 4B model has much smaller capabilities than ChatGPT's hosted models.
- Add rate limiting or Cloudflare Turnstile before sharing the site publicly. Do not expose an unrestricted proxy.

## Sogali AI integrations (Gmail + web search)

The chat interface now includes **Web search** and **Gmail** composer switches, plus a Gmail Connect button in Settings. These require the integration helper in `worker/sogali-integrations-addon.js` to be merged into the separate permanent `genai-api` Cloudflare Worker. Do not replace the existing Worker blindly: preserve its current chat, model and tunnel-registration routes.

### Configure the permanent genai-api Worker

1. Open Cloudflare Dashboard → Workers & Pages → `genai-api` → Edit code.
2. Open `worker/sogali-integrations-addon.js` in this repository and copy its contents into the Worker script above the existing `export default`.
3. At the beginning of the existing `fetch(request, env, ctx)` handler, insert:

   ```js
   const addon = await handleSogaliIntegration(request, env);
   if (addon) return addon;
   ```

4. Keep the existing `GENAI_KV` binding and `APP_PASSWORD` secret. Add these Worker secrets:
   - `BRAVE_SEARCH_API_KEY` — from the Brave Search API dashboard.
   - `GOOGLE_CLIENT_ID` — Google OAuth Web application client ID.
   - `GOOGLE_CLIENT_SECRET` — matching Google OAuth client secret.
5. Deploy the Worker.

### Configure Gmail OAuth in Google Cloud

1. Create/select a project at [Google Cloud Console](https://console.cloud.google.com/).
2. Enable **Gmail API** and configure the OAuth consent screen.
3. Create an OAuth Client ID with application type **Web application**.
4. Add this exact authorised redirect URI: `https://genai-api.gnvamsi9automation.workers.dev/auth/google/callback`.
5. Add your own Google account as a test user if the consent screen is in Testing mode.
6. Add the client ID and client secret to the Cloudflare Worker secrets above.

The integration requests only `gmail.readonly`. The current Gmail search endpoint returns message subjects, senders, dates and snippets; it does not send, delete or modify email. OAuth refresh tokens are stored in the existing Worker KV namespace. Restrict access to this personal Worker and do not share its workspace password.

### Configure web search

Create a Brave Search API key at [Brave Search API](https://api-dashboard.search.brave.com/). Add it as the `BRAVE_SEARCH_API_KEY` Worker secret. Brave currently documents a $5 monthly credit on its API plans; account activation requires a payment card. Check the current plan and pricing before enabling usage.

### Use the new controls

- Refresh Sogali AI with a hard refresh (Ctrl+Shift+R).
- Open Settings → Connect Gmail and approve Google's read-only permission.
- In the composer, select **Gmail** before asking about emails.
- Select **Web search** before asking for current information. Search results are passed to Qwen and displayed as source links.

Until the helper is merged into the permanent Worker and the secrets are configured, these controls will show configuration errors rather than silently pretending to work.
