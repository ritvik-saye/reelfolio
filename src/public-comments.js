const commentResponse = (body, status = 200) => Response.json(body, {status, headers: {"Cache-Control":"no-store"}});

export async function publicComments(req,env){
  if(req.method!=="POST") return commentResponse({error:"Use POST."},405);
  if(req.headers.get("content-type")!=="application/json" || (req.headers.get("origin") && req.headers.get("origin")!==new URL(req.url).origin)) return commentResponse({error:"Open Reelfolio to continue."},403);
  const input=await req.json().catch(()=>null)                                                     ;
  if(!input || typeof input.code!=="string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.code) || !["p","reel"].includes(input.post??"") || typeof input.replies!=="boolean") return commentResponse({error:"Enter a public Instagram post or Reel link."},400);
  if(!env.APIFY_TOKEN) return commentResponse({error:"Public comment lookup hasn’t been enabled by the site owner yet."},503);
  try {
    const endpoint="https://api.apify.com/v2/acts/apify~instagram-comment-scraper/run-sync-get-dataset-items";
    const result=await fetch(endpoint,{method:"POST",headers:{Authorization:"Bearer "+env.APIFY_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({directUrls:["https://www.instagram.com/"+input.post+"/"+input.code+"/"],resultsLimit:100,includeNestedComments:input.replies})});
    if(!result.ok) return commentResponse({error:"The comment provider could not complete the lookup. "+(input.replies?"Try again with replies turned off.":"Check the link or try again later.")},502);
    const items=await result.json();
    if(!Array.isArray(items)||items.some(x=>!x || x.error || x.errorDescription || x.id==null))return commentResponse({error:"Comments are unavailable for this link."},422);
    const rows=items.map(x=>({id:String(x.id),username:x.ownerUsername??"",text:x.text??"",timestamp:x.timestamp??"",parent_id:String(x.parentCommentId??x.parentId??"")}));
    return commentResponse({rows});
  }catch{return commentResponse({error:"The public comment provider is unavailable. Please try again later."},502);}
}
