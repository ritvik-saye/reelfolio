import {columns,sourceId,followerRows,makeFile} from "./data.mjs";
const $=id=>document.getElementById(id);
let mode="comments",rows=null,fileBase="",busy=false;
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
  $("source-hint").textContent=followers?"Enter the profile that matches your Instagram export.":"Paste a public Reel or post link. Load up to 100 top-level comments.";
  $("load").textContent=followers?"Load followers":"Load comments";
}
async function request(path,opts={}){
  if(location.protocol==="file:")throw Error("Open the localhost or hosted website to load live comments.");
  const r=await fetch("/api/ig/"+path,{cache:"no-store",...opts});
  if(!r.headers.get("content-type")?.includes("application/json"))throw Error("Live comments require the server-backed website.");
  const data=await r.json();if(!r.ok)throw Error(data.error||"The request failed. Please retry.");return data;
}
$("reels").onclick=()=>choose("comments");$("followers").onclick=()=>choose("followers");
for(const id of ["source","replies","files"])$(id).addEventListener("input",reset);
$("sample").onclick=()=>{preview(sampleRows[mode],"sample-"+mode,true);message("Showing fictional sample data. Download it to try a file format.");};
$("guide").onclick=()=>$("help").showModal();
document.querySelectorAll(".close").forEach(b=>b.onclick=()=>b.closest("dialog").close());
$("source-form").onsubmit=async e=>{
  e.preventDefault();if(busy)return;reset();
  try{
    const id=sourceId($("source").value,mode);
    busy=true;$("controls").disabled=true;$("sample").disabled=true;
    let data;
    if(mode==="followers"){message("Reading follower files…");data=await followerRows([...$("files").files]);}
    else {
      message("Loading public comments…");
      const post=/\/p\//.test($("source").value)?"p":"reel";
      const result=await request("public-comments",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:id,post,replies:$("replies").checked})});
      data=result.rows;
    }
    preview(data,id+"-"+mode);message(data.length>20?"Showing the first 20 rows. Your download includes all "+data.length.toLocaleString()+" rows.":"Your export is ready.");
  }catch(err){message(err.message||"Unable to load data. Please retry.",true);}
  finally{busy=false;$("controls").disabled=false;$("sample").disabled=false;}
};
$("download").onclick=()=>{if(rows===null)return;try{const format=$("format").value,blob=makeFile(mode,rows,format);
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="reelfolio-"+fileBase+"."+format;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}catch(err){message(err.message,true);}};