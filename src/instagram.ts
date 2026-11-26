

type Settings = { IG_APP_ID?: string; IG_APP_SECRET?: string; IG_REDIRECT_URI?: string };
type Route = { params: Promise<{ action: string }> };

const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "no-store"}});
const cookie = (name: string, value: string, age: number) => name+"="+value+"; Max-Age="+age+"; Path=/api/ig; Secure; HttpOnly; SameSite=Lax";
const read = (req: Request, key: string) => req.headers.get("cookie")?.split(/;\s*/).find(x => x.startsWith(key+"="))?.slice(key.length+1);
function redirect(location: string, cookies: string[] = []) {
  const headers = new Headers({location, "Cache-Control":"no-store", "Referrer-Policy":"no-referrer"});
  for (const c of cookies) headers.append("Set-Cookie",c);
  return new Response(null,{status:302,headers});
}
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
const decode = (str: string) => Uint8Array.from(atob(str.replaceAll("-","+").replaceAll("_","/")), x=>x.charCodeAt(0));
async function key(secret: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("reelfolio-session/"+secret));
  return crypto.subtle.importKey("raw",digest,"AES-GCM",false,["encrypt","decrypt"]);
}
async function seal(token: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const value = JSON.stringify({token,until:Date.now()+3500000});
  const cipher = await crypto.subtle.encrypt({name:"AES-GCM",iv},await key(secret),new TextEncoder().encode(value));
  return b64(iv)+"."+b64(new Uint8Array(cipher));
}
async function session(req: Request, cfg: Settings) {
  const value=read(req,"rf_session"), secret=cfg.IG_APP_SECRET;
  if (!value || !secret) return "";
  try {
    const [iv,cipher]=value.split(".");
    const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(iv)},await key(secret),decode(cipher));
    const data=JSON.parse(new TextDecoder().decode(plain));
    return data.until>Date.now()?data.token:"";
  } catch {return "";}
}
export async function GET(req: Request, ctx: Route, cfg: Settings) {
  const {action}=await ctx.params, url=new URL(req.url);
  const ready=Boolean(cfg.IG_APP_ID && cfg.IG_APP_SECRET && cfg.IG_REDIRECT_URI);
  if(action==="status") return json({oauth:ready,connected:Boolean(await session(req,cfg))});
  if(!ready) return json({error:"Instagram sign-in needs a configured Meta app."},503);
  if(action==="connect") {
    const state=b64(crypto.getRandomValues(new Uint8Array(32)));
    const q=new URLSearchParams({client_id:cfg.IG_APP_ID!,redirect_uri:cfg.IG_REDIRECT_URI!,response_type:"code",scope:"instagram_business_basic,instagram_business_manage_comments",state});
    return redirect("https://www.instagram.com/oauth/authorize?"+q,[cookie("rf_state",state,600)]);
  }
  if(action==="callback") {
    const clear=cookie("rf_state","",0);
    if(!url.searchParams.get("code") || !read(req,"rf_state") || url.searchParams.get("state")!==read(req,"rf_state")) return redirect("/?connection=failed",[clear]);
    try {
      const data=new FormData();
      for(const [k,v] of Object.entries({client_id:cfg.IG_APP_ID!,client_secret:cfg.IG_APP_SECRET!,grant_type:"authorization_code",redirect_uri:cfg.IG_REDIRECT_URI!,code:url.searchParams.get("code")!})) data.set(k,v);
      const result=await fetch("https://api.instagram.com/oauth/access_token",{method:"POST",body:data});
      const body=await result.json() as {access_token?:string};
      if(!result.ok || !body.access_token) return redirect("/?connection=failed",[clear]);
      return redirect("/",[clear,cookie("rf_session",await seal(body.access_token,cfg.IG_APP_SECRET!),3500)]);
    } catch {return redirect("/?connection=failed",[clear]);}
  }
  return json({error:"Unknown action."},404);
}
const fields = {media:"id,permalink,media_product_type",comments:"id,text,timestamp,from",replies:"id,text,timestamp,from"};
export async function POST(req: Request, ctx: Route, cfg: Settings) {
  const {action}=await ctx.params;
  if(req.headers.get("content-type")!=="application/json" || (req.headers.get("origin") && req.headers.get("origin")!==new URL(req.url).origin)) return json({error:"Open Reelfolio to continue."},403);
  if(action==="disconnect") {const res=json({ok:true});res.headers.append("Set-Cookie",cookie("rf_session","",0));return res;}
  if(action!=="page") return json({error:"Unknown action."},404);
  const token=req.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1] || await session(req,cfg);
  if(!token) return json({error:"Connect your Instagram account to load comments."},401);
  try {
    const {edge,id,after}=await req.json() as {edge:keyof typeof fields,id?:string,after?:string};
    if(!Object.hasOwn(fields,edge) || (edge!=="media" && !/^\d+$/.test(String(id)))) return json({error:"Invalid data request."},400);
    const url=new URL("https://graph.instagram.com/v27.0/"+(edge==="media"?"me":id)+"/"+edge);
    url.searchParams.set("fields",fields[edge]);url.searchParams.set("limit","100");
    if(after) url.searchParams.set("after",after);
    const response=await fetch(url,{headers:{Authorization:"Bearer "+token}});
    const data=await response.json() as {data?:unknown[],paging?:{next?:string,cursors?:{after?:string}},error?:{code?:number}};
    if(!response.ok || !Array.isArray(data.data)){
      const code=data.error?.code;
      const msg=code===190?"Instagram access expired or the token is invalid. Reconnect and try again.":[4,17,32,613].includes(code??0)?"Instagram’s request limit was reached. Try again later.":"Instagram could not return this data. Check account ownership and comment permissions.";
      return json({error:msg},response.ok?502:response.status);
    }
    if(data.paging?.next && !data.paging.cursors?.after) return json({error:"Instagram returned an incomplete page. Please retry."},502);
    return json({data:data.data,after:data.paging?.next?data.paging.cursors?.after:null});
  } catch {return json({error:"Could not contact Instagram. Please try again."},502);}
}

async function publicComments(req:Request,env:{APIFY_TOKEN?:string}){
  if(req.method!=="POST") return json({error:"Use POST."},405);
  if(req.headers.get("content-type")!=="application/json" || (req.headers.get("origin") && req.headers.get("origin")!==new URL(req.url).origin)) return json({error:"Open Reelfolio to continue."},403);
  const input=await req.json().catch(()=>null) as {code?:string,post?:string,replies?:boolean}|null;
  if(!input || typeof input.code!=="string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.code) || !["p","reel"].includes(input.post??"") || typeof input.replies!=="boolean") return json({error:"Enter a public Instagram post or Reel link."},400);
  if(!env.APIFY_TOKEN) return json({error:"Public comment lookup hasn’t been enabled by the site owner yet."},503);
  try {
    const endpoint="https://api.apify.com/v2/acts/apify~instagram-comment-scraper/run-sync-get-dataset-items";
    const result=await fetch(endpoint,{method:"POST",headers:{Authorization:"Bearer "+env.APIFY_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({directUrls:["https://www.instagram.com/"+input.post+"/"+input.code+"/"],resultsLimit:100,includeNestedComments:input.replies})});
    if(!result.ok) return json({error:"The comment provider could not complete the lookup. "+(input.replies?"Try again with replies turned off.":"Check the link or try again later.")},502);
    const items=await result.json();
    if(!Array.isArray(items)||items.some(x=>!x || x.error || x.errorDescription || x.id==null))return json({error:"Comments are unavailable for this link."},422);
    const rows=items.map(x=>({id:String(x.id),username:x.ownerUsername??"",text:x.text??"",timestamp:x.timestamp??"",parent_id:String(x.parentCommentId??x.parentId??"")}));
    return json({rows});
  }catch{return json({error:"The public comment provider is unavailable. Please try again later."},502);}
}
