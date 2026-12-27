const corsHeaders = origin => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-App-Password",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
});
function json(data,status,origin){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8",...corsHeaders(origin)}})}
export default {
  async fetch(request,env){
    const origin=request.headers.get("Origin")||"";
    const allowed=(env.ALLOWED_ORIGIN||"").split(",").map(x=>x.trim()).filter(Boolean);
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers:corsHeaders(allowed.includes(origin)?origin:"null")});
    if(!allowed.includes(origin))return new Response("Origin not allowed",{status:403});
    if(request.headers.get("X-App-Password")!==env.APP_PASSWORD)return json({error:"Incorrect workspace password."},401,origin);
    const url=new URL(request.url);
    if(url.pathname!=="/api/chat"&&url.pathname!=="/api/models")return json({error:"Not found"},404,origin);
    if(!env.UPSTREAM_BASE_URL||!env.OLLAMA_API_KEY)return json({error:"Worker secrets are not configured."},500,origin);
    const target=env.UPSTREAM_BASE_URL.replace(/\/$/,"")+(url.pathname==="/api/chat"?"/v1/chat/completions":"/v1/models");
    try{
      const headers={"Authorization":"Bearer "+env.OLLAMA_API_KEY,"Content-Type":"application/json"};
      const upstream=await fetch(target,{method:request.method,headers,body:request.method==="POST"?await request.text():undefined});
      const body=await upstream.text();
      return new Response(body,{status:upstream.status,headers:{"Content-Type":upstream.headers.get("Content-Type")||"application/json",...corsHeaders(origin),"Cache-Control":"no-store"}});
    }catch(error){return json({error:"Could not reach your Ollama gateway. Check the Colab session and tunnel URL."},502,origin)}
  }
};