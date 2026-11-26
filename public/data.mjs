export const columns={comments:["username","text","timestamp","id","parent_id"],followers:["username","profile_url","followed_at"]};
const handle=/^[a-zA-Z0-9._]{1,30}$/;
const reserved=new Set(["accounts","about","reel","reels","p","share","explore","stories","direct","developer","legal","web","tv","directory"]);
export function sourceId(input,mode){
  const raw=input.trim(); let url;
  try{url=new URL(/^https?:\/\//i.test(raw)?raw:"https://"+raw);}catch{}
  if(!url||!["http:","https:"].includes(url.protocol)||!["instagram.com","www.instagram.com","m.instagram.com"].includes(url.hostname)||url.port||url.username||url.password) throw Error("Enter a valid instagram.com link.");
  const parts=url.pathname.replace(/^\/|\/$/g,"").split("/");
  if(mode==="followers" && parts.length===1 && handle.test(parts[0]) && !reserved.has(parts[0].toLowerCase())) return parts[0];
  if(mode==="comments" && parts.length===2 && ["reel","reels","p"].includes(parts[0]) && /^[A-Za-z0-9_-]+$/.test(parts[1])) return parts[1];
  throw Error(mode==="followers"?"Enter the profile link for the account in your archive.":"Open the Reel on Instagram and copy its direct /reel/ link.");
}
export async function followerRows(files){
  if(!files.length) throw Error("Choose the followers JSON files from your Instagram export.");
  const rows=new Map();
  for(const file of files){
    if(!/^followers(?:_\d+)?\.json$/i.test(file.name)) throw Error("Choose only followers.json or followers_*.json files.");
    let parsed;try{parsed=JSON.parse(await file.text());}catch{throw Error(file.name+" is not a readable JSON file.");}
    const list=Array.isArray(parsed)?parsed:parsed?.relationships_followers;
    if(!Array.isArray(list)) throw Error(file.name+" is not an Instagram follower list.");
    for(const item of list){
      if(!Array.isArray(item?.string_list_data)||!item.string_list_data.length) throw Error("Unrecognized follower record in "+file.name+".");
      for(const entry of item.string_list_data){
        const fromHref=typeof entry?.href==="string"?entry.href.replace("instagram.com/_u/","instagram.com/"):null;
        let name=entry?.value||item.title;
        if(!name && fromHref) name=sourceId(fromHref,"followers");
        if(typeof name!=="string"||!handle.test(name)) throw Error("Unrecognized follower username in "+file.name+".");
        const stamp=entry.timestamp==null?NaN:Number(entry.timestamp)*1000;
        const date=new Date(stamp);
        if(!rows.has(name.toLowerCase())) rows.set(name.toLowerCase(),{username:name,profile_url:"https://www.instagram.com/"+name+"/",followed_at:Number.isFinite(date.valueOf())?date.toISOString():""});
      }
    }
  }
  return [...rows.values()];
}
async function* pages(call,edge,id){
  let after=null; const seen=new Set();
  do {
    const page=await call({edge,id,after});
    if(!Array.isArray(page.data)) throw Error("Instagram returned an unreadable page.");
    yield page.data;
    after=page.after;
    if(after && seen.has(after)) throw Error("Instagram repeated a page. Retry the export.");
    seen.add(after);
  }while(after);
}
export async function commentRows(code,replies,call,progress){
  let media;
  for await(const page of pages(call,"media")){
    media=page.find(m=>{try{return sourceId(m.permalink,"comments")===code && m.media_product_type==="REELS";}catch{return false;}});
    if(media)break;
  }
  if(!media) throw Error("This Reel wasn’t found on the connected account. Check the link and account.");
  const rows=new Map();
  const add=(c,parent)=>rows.set(c.id,{username:c.from?.username||"",text:c.text||"",timestamp:c.timestamp||"",id:String(c.id),parent_id:parent});
  for await(const page of pages(call,"comments",media.id)){
    for(const c of page){
      add(c,"");
      if(replies) for await(const children of pages(call,"replies",c.id)) for(const child of children) add(child,String(c.id));
      progress(rows.size);
    }
  }
  return [...rows.values()];
}
const encoder=new TextEncoder();
const xml=s=>String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const crcTable=Uint32Array.from({length:256},(_,i)=>{let crc=i;for(let j=0;j<8;j++)crc=crc&1?0xedb88320^(crc>>>1):crc>>>1;return crc>>>0;});
// XLSX is an Open Packaging Convention ZIP. Store each XML part uncompressed.
function zip(parts){
  const local=[],directory=[];let position=0,directorySize=0;
  function header(size,values){const bytes=new Uint8Array(size),v=new DataView(bytes.buffer);for(const [offset,n,width] of values)width===2?v.setUint16(offset,n,true):v.setUint32(offset,n,true);return bytes;}
  for(const [path,source] of Object.entries(parts)){
    const name=encoder.encode(path),data=encoder.encode(source);
    let crc=0xffffffff;for(const byte of data)crc=crcTable[(crc^byte)&255]^(crc>>>8);crc=(crc^0xffffffff)>>>0;
    const a=header(30,[[0,0x04034b50,4],[4,20,2],[12,33,2],[14,crc,4],[18,data.length,4],[22,data.length,4],[26,name.length,2]]);
    const b=header(46,[[0,0x02014b50,4],[4,20,2],[6,20,2],[14,33,2],[16,crc,4],[20,data.length,4],[24,data.length,4],[28,name.length,2],[42,position,4]]);
    local.push(a,name,data);directory.push(b,name);position+=a.length+name.length+data.length;directorySize+=b.length+name.length;
  }
  const count=Object.keys(parts).length;
  return new Blob([...local,...directory,header(22,[[0,0x06054b50,4],[8,count,2],[10,count,2],[12,directorySize,4],[16,position,4]])],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}
function workbook(keys,rows){
  if(rows.length>1048575) throw Error("Excel supports 1,048,575 data rows per sheet. Choose CSV or JSON for this list.");
  const ns="http://schemas.openxmlformats.org/",main=ns+"spreadsheetml/2006/main",rel=ns+"officeDocument/2006/relationships",pkg=ns+"package/2006/relationships";
  const sheet=[keys,...rows.map(r=>keys.map(k=>r[k]))].map((values,i)=>'<row r="'+(i+1)+'">'+values.map((v,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>').join("")+'</row>').join("");
  return zip({"[Content_Types].xml":'<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',"_rels/.rels":'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',"xl/workbook.xml":'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets><sheet name="Export" sheetId="1" r:id="rId1"/></sheets></workbook>',"xl/_rels/workbook.xml.rels":'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',"xl/worksheets/sheet1.xml":'<worksheet xmlns="'+main+'"><sheetData>'+sheet+'</sheetData></worksheet>'});
}
export function makeFile(mode,rows,format){
  const keys=columns[mode];
  if(format==="xlsx")return workbook(keys,rows);
  if(format==="json")return new Blob([JSON.stringify(rows,null,2)],{type:"application/json"});
  if(format==="txt")return new Blob([rows.map(r=>keys.map(k=>k+": "+r[k]).join("\n")).join("\n\n")],{type:"text/plain;charset=utf-8"});
  const sep=format==="tsv"?"\t":",";
  function cell(s){let v=String(s);if(/^\s*[=+@-]|^[\t\r\n]/.test(v))v="'"+v;return '"'+v.replaceAll('"','""')+'"';}
  return new Blob(["\uFEFF",[keys,...rows.map(r=>keys.map(k=>r[k]))].map(r=>r.map(cell).join(sep)).join("\r\n")],{type:format==="csv"?"text/csv;charset=utf-8":"text/tab-separated-values;charset=utf-8"});
}
