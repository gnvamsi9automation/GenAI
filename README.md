# GenAI — Your Personal AI Assistant

A lightweight ChatGPT-style web interface for your own Ollama model. The static website is designed for GitHub Pages or Cloudflare Pages. A Cloudflare Worker securely forwards requests to your FastAPI/Ollama gateway.

## What is included

- ChatGPT-inspired responsive interface
- Multiple conversations and browser-local chat history
- Dark/light appearance
- Copy responses, regenerate, clear and export Markdown
- Ollama API connection through a Cloudflare Worker
- No Ollama API key stored in browser JavaScript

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
