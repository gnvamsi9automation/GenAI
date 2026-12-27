(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const STORAGE_KEY = "genai_chats_v2";
  const legacyKey = "genai_chats_v1";
  const root = document.documentElement;
  const messagesEl = $("messages");
  const input = $("promptInput");
  let chats = loadChats();
  let activeId = chats[0]?.id || null;
  let busy = false;
  let toastTimer;
  let queuedAttachments = [];
  let abortController = null;

  function loadChats() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(legacyKey) || "[]";
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed.filter(c => c && c.id && Array.isArray(c.messages)) : [];
    } catch { return []; }
  }
  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(chats, (key, value) => key === "imageData" ? undefined : value)); }
    catch { showToast("Browser storage is full. Export and remove older chats."); }
  }
  function id() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function activeChat() { return chats.find(c => c.id === activeId) || null; }
  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[ch]);
  }
  function safeMarkdown(source) {
    let s = escapeHTML(source);
    const codeBlocks = [];
    s = s.replace(/```([\w-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const token = "%%CODEBLOCK" + codeBlocks.length + "%%";
      codeBlocks.push('<pre class="code-block"><div class="code-head"><span>' + escapeHTML(lang || "CODE") + '</span><button type="button" class="copy-code">Copy code</button></div><code>' + code.replace(/\n$/, "") + '</code></pre>');
      return token;
    });
    s = s.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
    s = s.replace(/^### (.+)$/gm, "<h3>$1</h3>").replace(/^## (.+)$/gm, "<h2>$1</h2>").replace(/^# (.+)$/gm, "<h1>$1</h1>");
    s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>");
    s = s.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');
    s = s.replace(/(?:^\n)?((?:[-*] .+(?:\n|$))+)/gm, block => "<ul>" + block.trim().split("\n").map(line => "<li>" + line.replace(/^[-*] /, "") + "</li>").join("") + "</ul>");
    s = s.replace(/(?:^\n)?((?:\d+\. .+(?:\n|$))+)/gm, block => "<ol>" + block.trim().split("\n").map(line => "<li>" + line.replace(/^\d+\. /, "") + "</li>").join("") + "</ol>");
    const blocks = s.split(/\n{2,}/).map(block => {
      if (!block) return "";
      if (/^%%CODEBLOCK\d+%%$/.test(block)) return block;
      if (/^<(h[1-3]|ul|ol|blockquote|pre)/.test(block)) return block;
      return "<p>" + block.replace(/\n/g, "<br>") + "</p>";
    }).join("");
    return blocks.replace(/%%CODEBLOCK(\d+)%%/g, (_, n) => codeBlocks[Number(n)]);
  }
  function showToast(message) {
    const el = $("toast"); el.textContent = message; el.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }
  function timeLabel(value) {
    try { return new Date(value || Date.now()).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"}); }
    catch { return ""; }
  }
  function renderMessage(message, index) {
    const user = message.role === "user";
    const row = document.createElement("article");
    row.className = "message-row " + (user ? "user-row" : "assistant-row");
    const avatar = document.createElement("div");
    avatar.className = "message-avatar " + (user ? "user-avatar" : "ai-avatar");
    avatar.textContent = user ? "Y" : "✳";
    const body = document.createElement("div");
    body.className = "message-body";
    const meta = document.createElement("div");
    meta.className = "message-meta";
    meta.innerHTML = "<b>" + (user ? "You" : "GenAI") + "</b><span>" + timeLabel(message.createdAt) + "</span>";
    const bubble = document.createElement("div");
    bubble.className = "message-content " + (user ? "user-bubble" : "assistant-bubble");
    bubble.innerHTML = safeMarkdown(message.content || "");
    body.append(meta, bubble);
    if (message.files?.length) { const files=document.createElement("div"); files.className="message-files"; message.files.forEach(name=>{const tag=document.createElement("span");tag.className="message-file";tag.textContent="▤ "+name;files.appendChild(tag)});body.appendChild(files); }
    const actions = document.createElement("div");
    actions.className = "message-actions";
    actions.innerHTML = '<button type="button" data-copy-message="' + index + '" title="Copy message">▢ <span>Copy</span></button>';
    if (!user) actions.innerHTML += '<button type="button" data-regenerate="' + index + '" title="Regenerate response">↻ <span>Regenerate</span></button>';
    if (user) actions.innerHTML += '<button type="button" data-edit-message="' + index + '" title="Edit and resend">✎ <span>Edit</span></button>';
    body.appendChild(actions);
    row.append(avatar, body);
    return row;
  }
  function render() {
    const chat = activeChat();
    $("welcome").classList.toggle("hidden", !!(chat && chat.messages.length));
    messagesEl.replaceChildren();
    if (chat) chat.messages.forEach((message, index) => messagesEl.appendChild(renderMessage(message, index)));
    $("currentTitle").textContent = chat?.title || "New conversation";
    renderChatList();
    $("modelPill").textContent = localStorage.getItem("genai_model") || "Ollama · connected through Worker";
    requestAnimationFrame(() => $("conversation").scrollTo({top:$("conversation").scrollHeight, behavior:"smooth"}));
  }
  function renderChatList() {
    const list = $("chatList");
    const query = $("chatSearch").value.trim().toLowerCase();
    list.replaceChildren();
    const filtered = [...chats].reverse().filter(chat => !query || (chat.title || "").toLowerCase().includes(query) || chat.messages.some(m => (m.content || "").toLowerCase().includes(query)));
    if (!filtered.length) {
      const empty = document.createElement("div"); empty.className = "empty-history";
      empty.textContent = query ? "No matching conversations" : "Your conversations will appear here.";
      list.appendChild(empty); return;
    }
    filtered.forEach(chat => {
      const item = document.createElement("div");
      item.className = "chat-item" + (chat.id === activeId ? " active" : "");
      const open = document.createElement("button"); open.className = "chat-open"; open.type = "button";
      open.innerHTML = '<span class="chat-glyph">◌</span><span class="chat-title">' + escapeHTML(chat.title || "New conversation") + '</span>';
      open.addEventListener("click", () => { activeId = chat.id; render(); $("sidebar").classList.remove("open"); });
      const more = document.createElement("button"); more.className = "chat-more"; more.type = "button"; more.title = "Conversation options"; more.textContent = "···";
      more.addEventListener("click", e => { e.stopPropagation(); const choice = prompt("Type rename or delete for this conversation:", "rename"); if (choice === null) return; if (choice.toLowerCase() === "delete") { if (confirm("Delete this conversation?")) { chats = chats.filter(c => c.id !== chat.id); if (activeId === chat.id) activeId = chats[0]?.id || null; persist(); render(); } } else if (choice.toLowerCase() === "rename") { const name = prompt("Enter a new conversation name:", chat.title || ""); if (name?.trim()) { chat.title = name.trim().slice(0, 80); persist(); render(); } } });
      item.append(open, more); list.appendChild(item);
    });
  }
  function createChat() {
    const chat = {id:id(), title:"New conversation", messages:[], createdAt:Date.now()};
    chats.push(chat); activeId = chat.id; persist(); render(); input.focus();
  }
  function settings() {
    return {url:sessionStorage.getItem("genai_worker_url") || "", password:sessionStorage.getItem("genai_app_password") || ""};
  }
  async function callWorker(path, body, signal) {
    const cfg = settings();
    if (!cfg.url || !cfg.password) throw new Error("Open Settings & connection and enter your Worker URL and workspace password.");
    const response = await fetch(cfg.url.replace(/\/$/, "") + path, {
      method: body ? "POST" : "GET",
      headers: {"Content-Type":"application/json", "X-App-Password":cfg.password},
      body: body ? JSON.stringify(body) : undefined, signal
    });
    const data = await response.json().catch(() => ({error:"The server returned an invalid response."}));
    if (!response.ok) throw new Error(data.error || data.message || ("Request failed (" + response.status + ")"));
    return data;
  }
  async function sendMessage(text, regenerate, attachments = []) {
    if (busy || !text.trim()) return;
    if (!activeChat()) createChat();
    const chat = activeChat();
    if (regenerate) {
      if (chat.messages.at(-1)?.role === "assistant") chat.messages.pop();
    } else {
      chat.messages.push({role:"user", content:text.trim(), files:attachments.map(a=>a.name), imageData:attachments.filter(a=>a.dataUrl).map(a=>a.dataUrl), createdAt:Date.now()});
      if (chat.title === "New conversation") chat.title = text.trim().replace(/\s+/g, " ").slice(0, 42);
    }
    persist(); render(); busy = true; $("sendBtn").disabled = false; $("sendBtn").innerHTML = "<span>■</span>"; $("sendBtn").title = "Stop generating";
    const pending = document.createElement("div"); pending.className = "thinking-row";
    pending.innerHTML = '<div class="thinking-mark">✳</div><div><b>GenAI is thinking</b><div class="thinking-dots"><i></i><i></i><i></i></div></div>';
    messagesEl.appendChild(pending); $("conversation").scrollTop = $("conversation").scrollHeight;
    try {
      abortController = new AbortController();
      const result = await callWorker("/api/chat", {messages:chat.messages.map(m => m.role==="user" && m.imageData?.length ? {role:m.role,content:[{type:"text",text:m.content},...m.imageData.map(url=>({type:"image_url",image_url:{url}}))]} : ({role:m.role,content:m.content})),temperature:0.7},abortController.signal);
      const answer = result.choices?.[0]?.message?.content;
      if (typeof answer !== "string" || !answer.trim()) throw new Error("The model returned an empty response.");
      chat.messages.push({role:"assistant", content:answer, createdAt:Date.now()});
    } catch (error) {
      if (error.name === "AbortError") chat.messages.push({role:"assistant",content:"_Generation stopped._",createdAt:Date.now()});
      else chat.messages.push({role:"assistant",content:"**I could not reach your AI server.**\n\n"+error.message+"\n\nCheck that your Colab runtime, Ollama, FastAPI gateway and Cloudflare tunnel are running.",createdAt:Date.now()});
    } finally {
      abortController=null; persist(); busy = false; $("sendBtn").disabled = false; $("sendBtn").innerHTML = "<span>↑</span>"; $("sendBtn").title = "Send message"; render(); input.focus();
    }
  }
  function download(name, content, type) {
    const blob = new Blob([content], {type:type || "text/markdown"});
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportChat(chat) {
    if (!chat) return showToast("There is no conversation to export.");
    const content = "# " + (chat.title || "GenAI conversation") + "\n\n" + chat.messages.map(m => "**" + (m.role === "user" ? "You" : "GenAI") + "**\n\n" + m.content).join("\n\n---\n\n");
    download((chat.title || "genai-chat").replace(/[^a-z0-9-_]/gi, "-") + ".md", content);
    showToast("Conversation exported.");
  }


  function renderAttachmentTray() {
    const tray=$("attachmentTray"); if(!tray)return;
    tray.replaceChildren();tray.classList.toggle("hidden",!queuedAttachments.length);
    queuedAttachments.forEach((f,i)=>{const chip=document.createElement("span");chip.className="attachment-chip";chip.textContent=(f.dataUrl?"▧ ":"▤ ")+f.name;const x=document.createElement("button");x.type="button";x.textContent="×";x.onclick=()=>{queuedAttachments.splice(i,1);renderAttachmentTray()};chip.appendChild(x);tray.appendChild(chip)});
  }
  async function extractFile(file) {
    const ext=file.name.split(".").pop().toLowerCase();
    if(file.size>12*1024*1024)throw new Error(file.name+" exceeds 12 MB.");
    if(file.type.startsWith("image/")||["png","jpg","jpeg","webp"].includes(ext)){if(file.size>5*1024*1024)throw new Error("Images must be 5 MB or smaller.");return{name:file.name,size:file.size,dataUrl:await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(file)})}}
    if(ext==="pdf"){if(!window.pdfjsLib)throw new Error("PDF reader is loading; refresh and retry.");pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";const pdf=await pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise;let out="";for(let p=1;p<=Math.min(pdf.numPages,40);p++){const page=await pdf.getPage(p);const c=await page.getTextContent();out+="\n"+c.items.map(x=>x.str).join(" ")}return{name:file.name,size:file.size,extracted:out.slice(0,60000)}}
    if(ext==="docx"){if(!window.mammoth)throw new Error("Word reader is loading.");const r=await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()});return{name:file.name,size:file.size,extracted:r.value.slice(0,60000)}}
    if(["xlsx","xls"].includes(ext)){if(!window.XLSX)throw new Error("Excel reader is loading.");const wb=XLSX.read(await file.arrayBuffer(),{type:"array"});let out="";wb.SheetNames.slice(0,8).forEach(n=>out+="\n## "+n+"\n"+XLSX.utils.sheet_to_csv(wb.Sheets[n]).slice(0,20000));return{name:file.name,size:file.size,extracted:out.slice(0,60000)}}
    if(ext==="pptx"){if(!window.JSZip)throw new Error("PowerPoint reader is loading.");const zip=await JSZip.loadAsync(await file.arrayBuffer());const slides=Object.keys(zip.files).filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n)).sort();let out="";for(const n of slides.slice(0,30)){const xml=await zip.files[n].async("text");out+="\n"+xml.replace(/<a:br\/>/g,"\n").replace(/<\/a:p>/g,"\n").replace(/<[^>]+>/g," ").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">");}return{name:file.name,size:file.size,extracted:out.slice(0,60000)}}
    if(["txt","md","csv","json","xml","html","css","js","py","sql","log"].includes(ext)||file.type.startsWith("text/"))return{name:file.name,size:file.size,extracted:(await file.text()).slice(0,60000)};
    throw new Error("Unsupported file type: "+file.name);
  }
  $("attachBtn").addEventListener("click",()=>$("fileInput").click());
  $("fileInput").addEventListener("change",async e=>{for(const f of [...e.target.files]){try{queuedAttachments.push(await extractFile(f));showToast("Added "+f.name)}catch(err){showToast(err.message)}}e.target.value="";renderAttachmentTray();input.focus()});
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  $("voiceBtn").addEventListener("click",()=>{if(!SR){showToast("Voice input needs Chrome or Edge.");return}const rec=new SR();rec.lang=navigator.language||"en-IN";rec.interimResults=true;rec.onresult=e=>{let t="";for(let i=e.resultIndex;i<e.results.length;i++)t+=e.results[i][0].transcript;input.value=t;input.dispatchEvent(new Event("input"))};rec.onerror=e=>showToast("Voice input: "+e.error);rec.onend=()=>{$("voiceBtn").classList.remove("recording");$("voiceBtn").textContent="♩ Voice"};$("voiceBtn").classList.add("recording");$("voiceBtn").textContent="● Listening…";rec.start()});
  $("chatForm").addEventListener("dragover",e=>{e.preventDefault();$("chatForm").classList.add("drag-active")});
  $("chatForm").addEventListener("dragleave",()=>$("chatForm").classList.remove("drag-active"));
  $("chatForm").addEventListener("drop",async e=>{e.preventDefault();$("chatForm").classList.remove("drag-active");for(const f of [...e.dataTransfer.files]){try{queuedAttachments.push(await extractFile(f))}catch(err){showToast(err.message)}}renderAttachmentTray()});

  $("chatForm").addEventListener("submit", e => { e.preventDefault(); if(busy){abortController?.abort();return;} const text=input.value.trim();if(!text&&!queuedAttachments.length)return;const files=queuedAttachments;queuedAttachments=[];renderAttachmentTray();const context=files.filter(f=>f.extracted).map(f=>"\n\n[Attached file: "+f.name+"]\n"+f.extracted).join("");const images=files.filter(f=>f.dataUrl);const message=(text||"Please analyse the attached file(s).")+context+(images.length?"\n\n[Image attachment(s): "+images.map(f=>f.name).join(", ")+"]":"");input.value="";input.style.height="auto";sendMessage(message,false,files); });
  input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("chatForm").requestSubmit(); } });
  input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 190) + "px"; });
  $("newChatBtn").addEventListener("click", createChat);
  document.querySelectorAll("[data-prompt]").forEach(button => button.addEventListener("click", () => { input.value = button.dataset.prompt; input.focus(); input.style.height = "auto"; input.style.height = input.scrollHeight + "px"; }));
  $("chatSearch").addEventListener("input", renderChatList);
  messagesEl.addEventListener("click", e => {
    const copy = e.target.closest("[data-copy-message]");
    if (copy) { const message = activeChat()?.messages[Number(copy.dataset.copyMessage)]; if (message) navigator.clipboard.writeText(message.content).then(() => showToast("Message copied."), () => showToast("Clipboard access was blocked.")); }
    const regenerate = e.target.closest("[data-regenerate]");
    if (regenerate && activeChat()) { const lastUser = [...activeChat().messages].reverse().find(m => m.role === "user"); if (lastUser) sendMessage(lastUser.content, true); }
    const edit = e.target.closest("[data-edit-message]");
    if (edit && activeChat()) { const index = Number(edit.dataset.editMessage); const message = activeChat().messages[index]; if (message?.role === "user") { input.value = message.content; input.focus(); activeChat().messages = activeChat().messages.slice(0, index); persist(); render(); } }
    const codeCopy = e.target.closest(".copy-code");
    if (codeCopy) { const code = codeCopy.closest("pre").querySelector("code").textContent; navigator.clipboard.writeText(code).then(() => showToast("Code copied.")); }
  });
  $("settingsBtn").addEventListener("click", () => {
    $("workerUrl").value = sessionStorage.getItem("genai_worker_url") || "";
    $("appPassword").value = sessionStorage.getItem("genai_app_password") || "";
    $("settingsModal").classList.remove("hidden");
  });
  $("closeSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
  $("settingsModal").addEventListener("click", e => { if (e.target === $("settingsModal")) $("settingsModal").classList.add("hidden"); });
  $("saveSettings").addEventListener("click", () => {
    const url = $("workerUrl").value.trim();
    if (!/^https:\/\//i.test(url)) { $("connectionStatus").textContent = "Please enter a valid HTTPS Worker URL."; $("connectionStatus").className = "connection-status error"; return; }
    sessionStorage.setItem("genai_worker_url", url); sessionStorage.setItem("genai_app_password", $("appPassword").value);
    $("connectionStatus").textContent = "Settings saved in this browser session."; $("connectionStatus").className = "connection-status success"; showToast("Connection settings saved.");
  });
  $("testConnection").addEventListener("click", async () => {
    const status = $("connectionStatus"); status.textContent = "Testing your Worker…"; status.className = "connection-status";
    try {
      const url = $("workerUrl").value.trim(); const password = $("appPassword").value;
      if (!url || !password) throw new Error("Enter both the Worker URL and workspace password.");
      const response = await fetch(url.replace(/\/$/, "") + "/api/models", {headers:{"X-App-Password":password}});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Connection failed (" + response.status + ")");
      status.textContent = "Connected successfully. Your model endpoint is responding."; status.className = "connection-status success";
      $("modelPill").textContent = "Ollama · connected";
    } catch (error) { status.textContent = error.message; status.className = "connection-status error"; }
  });
  $("themeBtn").addEventListener("click", () => {
    root.classList.toggle("light"); localStorage.setItem("genai_theme", root.classList.contains("light") ? "light" : "dark");
    showToast(root.classList.contains("light") ? "Light appearance enabled." : "Dark appearance enabled.");
  });
  if (localStorage.getItem("genai_theme") === "light") root.classList.add("light");
  $("menuBtn").addEventListener("click", () => $("sidebar").classList.add("open"));
  $("sidebarClose").addEventListener("click", () => $("sidebar").classList.remove("open"));
  $("clearBtn").addEventListener("click", () => { const chat = activeChat(); if (chat && confirm("Clear all messages in this conversation?")) { chat.messages = []; chat.title = "New conversation"; persist(); render(); } });
  $("exportBtn").addEventListener("click", () => exportChat(activeChat()));
  $("exportAllBtn").addEventListener("click", () => { if (!chats.length) return showToast("No conversations to export."); download("genai-all-conversations.json", JSON.stringify(chats, null, 2), "application/json"); showToast("All conversations exported."); });
  document.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); createChat(); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") { e.preventDefault(); createChat(); }
    if (e.key === "/" && !["INPUT","TEXTAREA"].includes(document.activeElement.tagName)) { e.preventDefault(); $("chatSearch").focus(); }
    if (e.key === "Escape") { $("settingsModal").classList.add("hidden"); $("sidebar").classList.remove("open"); }
  });
  if (!chats.length) { const migrated = loadChats(); if (migrated.length) chats = migrated; }
  if (!activeChat()) { if (chats.length) activeId = chats[0].id; else { const c = {id:id(), title:"New conversation", messages:[], createdAt:Date.now()}; chats.push(c); activeId = c.id; persist(); } }
  render();
})();