(() => {
  const $ = id => document.getElementById(id);
  const KEY = "genai_chats_v1";
  const root = document.documentElement;
  let chats = loadChats(), activeId = chats[0]?.id || null, busy = false;
  const messagesEl = $("messages"), input = $("promptInput");

  function loadChats(){try{return JSON.parse(localStorage.getItem(KEY)||"[]")}catch{return []}}
  function save(){localStorage.setItem(KEY,JSON.stringify(chats))}
  function newId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
  function current(){return chats.find(c=>c.id===activeId)}
  function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
  function renderMarkdown(text){
    let s=escapeHtml(text);
    s=s.replace(/```([\w-]*)\n?([\s\S]*?)```/g,(_,lang,code)=>'<pre><code>'+code.trim()+'</code></pre>');
    s=s.replace(/`([^`]+)`/g,'<code>$1</code>');
    s=s.replace(/^### (.*)$/gm,'<h3>$1</h3>').replace(/^## (.*)$/gm,'<h2>$1</h2>').replace(/^# (.*)$/gm,'<h1>$1</h1>');
    s=s.replace(/**(.*?)**/g,'<strong>$1</strong>').replace(/*(.*?)*/g,'<em>$1</em>');
    s=s.replace(/(?:^|\n)([-*] .+(?:\n[-*] .+)*)/g,m=>'<ul>'+m.trim().split('\n').map(x=>'<li>'+x.replace(/^[-*] /,'')+'</li>').join('')+'</ul>');
    return s.split(/\n{2,}/).map(block=>block.startsWith('<pre>')||block.startsWith('<ul>')||/^<h[1-3]>/.test(block)?block:'<p>'+block.replace(/\n/g,'<br>')+'</p>').join('');
  }
  function render(){
    $("welcome").classList.toggle("hidden",!!(current()?.messages.length));
    messagesEl.innerHTML="";
    const chat=current(); if(!chat)return;
    chat.messages.forEach((m,i)=>{
      const row=document.createElement("article"); row.className="message "+m.role;
      row.innerHTML='<div class="message-avatar">'+(m.role==="user"?"Y":"✳")+'</div><div class="message-content">'+renderMarkdown(m.content)+'</div>';
      if(m.role==="assistant"){
        const tools=document.createElement("div");tools.className="message-tools";
        tools.innerHTML='<button data-copy="'+i+'">Copy</button><button data-regenerate="'+i+'">Regenerate</button>';
        row.querySelector(".message-content").appendChild(tools);
      }
      messagesEl.appendChild(row);
    });
    $("chatList").innerHTML="";
    [...chats].reverse().forEach(c=>{
      const item=document.createElement("div");item.className="chat-item"+(c.id===activeId?" active":"");
      item.innerHTML='<span>▤</span><span class="chat-name">'+escapeHtml(c.title||"New chat")+'</span><button class="delete-chat" title="Delete chat">×</button>';
      item.addEventListener("click",e=>{if(e.target.closest(".delete-chat")){chats=chats.filter(x=>x.id!==c.id);if(activeId===c.id)activeId=chats[0]?.id||null;save();render();return}activeId=c.id;render();$("sidebar").classList.remove("open")});
      $("chatList").appendChild(item);
    });
    $("modelPill").textContent=localStorage.getItem("genai_model")||"Ollama";
    messagesEl.scrollTop=messagesEl.scrollHeight;
  }
  function createChat(){const c={id:newId(),title:"New chat",messages:[]};chats.push(c);activeId=c.id;save();render();input.focus()}
  function config(){return {url:sessionStorage.getItem("genai_worker_url")||"",password:sessionStorage.getItem("genai_app_password")||""}}
  async function api(path,body){
    const c=config();if(!c.url||!c.password)throw new Error("Open Settings and enter your Worker URL and workspace password.");
    const response=await fetch(c.url.replace(/\/$/,"")+path,{method:body?"POST":"GET",headers:{"Content-Type":"application/json","X-App-Password":c.password},body:body?JSON.stringify(body):undefined});
    const data=await response.json().catch(()=>({error:"The server returned an unreadable response."}));
    if(!response.ok)throw new Error(data.error||data.message||("Request failed ("+response.status+")"));
    return data;
  }
  async function send(text,regenerate=false){
    if(busy||!text.trim())return;
    if(!current())createChat();
    const chat=current();
    if(regenerate){const last=chat.messages[chat.messages.length-1];if(last?.role==="assistant")chat.messages.pop();}
    else{chat.messages.push({role:"user",content:text.trim()});if(chat.title==="New chat")chat.title=text.trim().slice(0,38)}
    save();render();busy=true;$("sendBtn").disabled=true;
    const typing=document.createElement("div");typing.className="typing";typing.textContent="GenAI is thinking…";messagesEl.appendChild(typing);messagesEl.scrollTop=messagesEl.scrollHeight;
    try{
      const result=await api("/api/chat",{messages:chat.messages.map(m=>({role:m.role,content:m.content})),temperature:0.7});
      const answer=result.choices?.[0]?.message?.content;
      if(!answer)throw new Error("The model returned an empty response.");
      chat.messages.push({role:"assistant",content:answer});save();
    }catch(err){chat.messages.push({role:"assistant",content:"**Connection error**\n\n"+err.message+"\n\nCheck that your Colab Ollama server and Cloudflare tunnel are running, then verify Settings."});save()}
    finally{busy=false;$("sendBtn").disabled=false;render();input.focus()}
  }
  $("chatForm").addEventListener("submit",e=>{e.preventDefault();const t=input.value;input.value="";input.style.height="auto";send(t)});
  input.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();$("chatForm").requestSubmit()}});
  input.addEventListener("input",()=>{input.style.height="auto";input.style.height=Math.min(input.scrollHeight,180)+"px"});
  $("newChatBtn").onclick=createChat;
  document.querySelectorAll(".suggestion").forEach(b=>b.onclick=()=>send(b.dataset.prompt));
  messagesEl.addEventListener("click",e=>{
    const copy=e.target.closest("[data-copy]");if(copy){const m=current()?.messages[Number(copy.dataset.copy)];if(m)navigator.clipboard.writeText(m.content).then(()=>copy.textContent="Copied");}
    const regen=e.target.closest("[data-regenerate]");if(regen){const ms=current()?.messages||[];const user=[...ms].reverse().find(m=>m.role==="user");if(user)send(user.content,true)}
  });
  $("settingsBtn").onclick=()=>{$("workerUrl").value=sessionStorage.getItem("genai_worker_url")||"";$("appPassword").value=sessionStorage.getItem("genai_app_password")||"";$("settingsModal").classList.remove("hidden")};
  $("closeSettings").onclick=()=>$("settingsModal").classList.add("hidden");
  $("settingsModal").addEventListener("click",e=>{if(e.target===$("settingsModal"))$("settingsModal").classList.add("hidden")});
  $("saveSettings").onclick=()=>{sessionStorage.setItem("genai_worker_url",$("workerUrl").value.trim());sessionStorage.setItem("genai_app_password",$("appPassword").value);$("connectionStatus").textContent="Settings saved in this browser session."; $("connectionStatus").className="connection-status ok"};
  $("testConnection").onclick=async()=>{const s=$("connectionStatus");s.textContent="Checking…";s.className="connection-status";try{const url=$("workerUrl").value.trim();const pass=$("appPassword").value;const r=await fetch(url.replace(/\/$/,"")+"/api/models",{headers:{"X-App-Password":pass}});const d=await r.json();if(!r.ok)throw new Error(d.error||"Connection failed");s.textContent="Connected. Model endpoint is responding.";s.className="connection-status ok"}catch(e){s.textContent=e.message;s.className="connection-status error"}};
  $("themeBtn").onclick=()=>{root.classList.toggle("light");localStorage.setItem("genai_theme",root.classList.contains("light")?"light":"dark")};
  if(localStorage.getItem("genai_theme")==="light")root.classList.add("light");
  $("menuBtn").onclick=()=>$("sidebar").classList.toggle("open");
  $("clearBtn").onclick=()=>{if(current()&&confirm("Clear all messages in this chat?")){current().messages=[];current().title="New chat";save();render()}};
  $("exportBtn").onclick=()=>{const c=current();if(!c)return;const text=c.messages.map(m=>(m.role==="user"?"You":"GenAI")+":\n"+m.content).join("\n\n---\n\n");const blob=new Blob([text],{type:"text/markdown"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=(c.title||"genai-chat").replace(/[^a-z0-9-_]/gi,"-")+".md";a.click();URL.revokeObjectURL(a.href)};
  if(!chats.length)createChat();else render();
})();