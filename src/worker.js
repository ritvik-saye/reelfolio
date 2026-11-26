export default {async fetch(req,env){
  const url=new URL(req.url);
  if(url.pathname==="/api/ig/public-comments") return publicComments(req,env);
  if(url.pathname.startsWith("/api/ig/")){
    const method={GET,POST}[req.method];
    if(!method) return new Response(null,{status:405});
    return method(req,{params:{action:url.pathname.slice(8)}},env);
  }
  if(!["GET","HEAD"].includes(req.method)) return new Response(null,{status:405});
  const path=url.pathname==="/"? "index.html":url.pathname.slice(1);
  if(!Object.hasOwn(assets,path)) return new Response("Page not found",{status:404});
  const {body,type}=assets[path];
  return new Response(req.method==="HEAD"?null:body,{headers:{"Content-Type":type+"; charset=utf-8","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'"}});
}};
