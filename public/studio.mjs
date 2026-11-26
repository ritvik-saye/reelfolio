import {columns,sourceId,followerRows,commentRows,makeFile} from "./data.mjs";
const $=id=>document.getElementById(id);
let mode="comments",rows=null,fileBase="",access="",connected=false,oauth=false,busy=false;
const accounts=["mira.frames","studio.north","jules.edits"];
const sampleRows={
  comments:accounts.map((username,i)=>({username,text:["That last transition! How did you time it?","Cut on the second beat, then hold for a frame.","Saving this for my next edit."][i],timestamp:"2026-05-12T10:0"+i+":00Z",id:String(101+i),parent_id:i===1?"101":""})),
  followers:accounts.map((username,i)=>({username,profile_url:"https://www.instagram.com/"+username+"/",followed_at:"2026-05-1"+i+"T08:00:00Z"}))};
function message(value="",error=false){$("message").textContent=value;$("message").classList.toggle("error",error);}
function preview(data,name="",sample=false){
  rows=data;fileBase=name;
  $("count").textContent=(sample?"Sample · ":"")+(rows?.length||0).toLocaleString()+" rows";
  $("download").disabled=data===null;$("empty").hidden=Boolean(data?.length);$("table-wrap").hidden=!data?.length;
  $("empty").querySelector("strong").textContent=data===null?"Your preview will appear here":"No rows in this export";
  $("empty").querySelector("p").textContent=data===null?"Load your data or try a sample.":"You can still download the empty dataset.";
  const table=$("table");table.replaceChildren();
  if(!data?.length)return;
  const header=table.createTHead().insertRow();for(const col of columns[mode]){const th=document.createElement("th");th.scope="col";th.textContent=col.replaceAll("_"," ");header.append(th);}
  const body=table.createTBody();
  for(const record of data.slice(0,20)){const tr=body.insertRow();for(const col of columns[mode])tr.insertCell().textContent=record[col];}
}
function reset(){preview(null);message();}
function choose(next){
  mode=next;reset();$("source").value="";$("files").value="";
  const followers=mode==="followers";
  $("ig-options").hidden=followers;$("file-options").hidden=!followers;
  $("reels").setAttribute("aria-pressed",String(!followers));$("followers").setAttribute("aria-pressed",String(followers));
  $("source-label").textContent=followers?"Instagram profile link":"Instagram Reel link";
  $("source").placeholder=followers?"https://www.instagram.com/yourname/":"https://www.instagram.com/reel/…";
  $("source-hint").textContent=followers?"Enter the profile that matches your Instagram export.":"Use a Reel from your own Creator or Business account.";
  $("load").textContent=followers?"Load followers":"Load comments";
}
function connectionUI(){
  $("connection-state").textContent=access?"Access token selected":connected?"Instagram connected":"Instagram account";
  $("connect").textContent=access||connected?"Manage":"Connect";
  $("oauth").hidden=!oauth;$("disconnect").hidden=!access&&!connected;
  $("login-help").textContent=oauth?"Sign in with your professional account, or use a Meta developer token.":"Instagram sign-in hasn’t been configured for this site. To load live comments, use a token from your Meta developer app.";
}
async function request(path,opts={}){
  const r=await fetch("/api/ig/"+path,{cache:"no-store",...opts});
  const data=await r.json();if(!r.ok)throw Error(data.error||"The request failed. Please retry.");return data;
}
async function page(payload){
  return request("page",{method:"POST",headers:{"Content-Type":"application/json",...(access?{Authorization:"Bearer "+access}:{})},body:JSON.stringify(payload)});
}
$("reels").onclick=()=>choose("comments");$("followers").onclick=()=>choose("followers");
for(const id of ["source","replies","files"])$(id).addEventListener("input",reset);
$("sample").onclick=()=>{preview(sampleRows[mode],"sample-"+mode,true);message("Showing fictional sample data. Download it to try a file format.");};
$("guide").onclick=()=>$("help").showModal();
$("connect").onclick=()=>{connectionUI();$("connection").showModal();};
document.querySelectorAll(".close").forEach(b=>b.onclick=()=>b.closest("dialog").close());
$("token-form").onsubmit=e=>{e.preventDefault();const token=$("token").value.trim();if(!token)return;access=token;$("token").value="";$("connection").close();reset();connectionUI();message("Token selected. Load comments to verify access.");};
$("disconnect").onclick=async()=>{try{await request("disconnect",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});access="";connected=false;reset();connectionUI();$("connection").close();}catch(err){message(err.message,true);$("connection").close();}};
$("source-form").onsubmit=async e=>{
  e.preventDefault();if(busy)return;reset();
  try{
    const id=sourceId($("source").value,mode);
    if(mode==="comments"&&!access&&!connected){connectionUI();$("connection").showModal();return;}
    busy=true;$("controls").disabled=true;$("sample").disabled=true;
    let data;
    if(mode==="followers"){message("Reading follower files…");data=await followerRows([...$("files").files]);}
    else{message("Finding your Reel on Instagram…");data=await commentRows(id,$("replies").checked,page,n=>message("Reading comments and replies… "+n.toLocaleString()+" rows"));}
    preview(data,id+"-"+mode);message(data.length>20?"Showing the first 20 rows. Your download includes all "+data.length.toLocaleString()+" rows.":"Your export is ready.");
  }catch(err){message(err.message||"Unable to load data. Please retry.",true);}
  finally{busy=false;$("controls").disabled=false;$("sample").disabled=false;}
};
$("download").onclick=()=>{if(rows===null)return;try{const format=$("format").value,blob=makeFile(mode,rows,format);
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="reelfolio-"+fileBase+"."+format;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}catch(err){message(err.message,true);}};
connectionUI();
request("status").then(s=>{oauth=s.oauth;connected=s.connected;connectionUI();}).catch(()=>message("Couldn’t check Instagram sign-in. Follower files and sample exports are available.",true));
if(new URLSearchParams(location.search).get("connection")==="failed"){message("Instagram connection was cancelled or expired. Please reconnect.",true);history.replaceState(null,"","/");}
