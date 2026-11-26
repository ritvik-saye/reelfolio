import test from "node:test";
import assert from "node:assert/strict";
import {sourceId,followerRows,commentRows,makeFile} from "../public/data.mjs";
import "../build.mjs";
const {default:worker}=await import("../dist/server/index.js");
const file=(name,rows)=>new File([JSON.stringify(rows)],name);
test("shared links normalize and unrelated hosts are rejected",()=>{
 assert.equal(sourceId("https://www.instagram.com/reel/Ab_4/?igsh=1","comments"),"Ab_4");
 assert.equal(sourceId("instagram.com/studio.north/","followers"),"studio.north");
 assert.throws(()=>sourceId("https://instagram.com.evil.com/reel/id","comments"));
});
test("follower archives merge every part, deduplicate and reject following files",async()=>{
 const a={string_list_data:[{value:"editor",timestamp:1}]}, b={string_list_data:[{href:"https://www.instagram.com/_u/jane/"}]};
 const rows=await followerRows([file("followers_1.json",[a]),file("followers_2.json",[a,b])]);
 assert.deepEqual(rows.map(r=>r.username),["editor","jane"]);assert.equal(rows[0].followed_at,"1970-01-01T00:00:01.000Z");
 assert.deepEqual(await followerRows([file("followers_1.json",[])]),[]);
 await assert.rejects(followerRows([file("following.json",[a])]));
});
test("each media, comment and reply page contributes to the final dataset",async()=>{
 const result=await commentRows("ABC",true,async({edge,id,after})=>{
 if(edge==="media")return after?{data:[{id:"1",permalink:"https://instagram.com/reel/ABC/",media_product_type:"REELS"}]}:{data:[],after:"2"};
 if(edge==="comments")return after?{data:[{id:"6"}]}:{data:[{id:"2",from:{username:"jane"},text:"first"}],after:"3"};
 if(id==="2")return after?{data:[{id:"5"}]}:{data:[{id:"3"}],after:"4"};
 return {data:[]};},()=>{});
 assert.deepEqual(result.map(r=>[r.id,r.parent_id]),[["2",""],["3","2"],["5","2"],["6",""]]);
});
test("all download formats preserve Unicode and formula-safe spreadsheet cells",async()=>{
 const row={username:"editor",text:'=1+"🌻"\nline',id:"42",parent_id:"",timestamp:""};
 assert.equal(JSON.parse(await makeFile("comments",[row],"json").text())[0].text,row.text);
 for(const ext of ["csv","tsv"])assert.match(await makeFile("comments",[row],ext).text(),/['\u0027]=1\+""🌻""/u);
 assert.match(await makeFile("comments",[row],"txt").text(),/🌻/);
 const x=await makeFile("comments",[row],"xlsx").arrayBuffer();assert.equal(new DataView(x).getUint32(0,true),0x04034b50);
});
test("site entry and API status serve; Graph calls require credentials",async()=>{
 const request=(path,init)=>worker.fetch(new Request("https://example.test"+path,init),{});
 const home=await request("/");assert.equal(home.status,200);assert.match(await home.text(),/Export workspace/);
 assert.deepEqual(await (await request("/api/ig/status")).json(),{oauth:false,connected:false});
 assert.equal((await request("/api/ig/page",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})).status,401);
});
test("public links need only the operator's provider key",async t=>{
 const req=()=>new Request("https://example.test/api/ig/public-comments",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:"ABC",post:"reel",replies:false})});
 assert.equal((await worker.fetch(req(),{})).status,503);
 t.mock.method(globalThis,"fetch",async(url,opts)=>{
   assert.equal(opts.headers.Authorization,"Bearer test-key");
   assert.deepEqual(JSON.parse(opts.body).directUrls,["https://www.instagram.com/reel/ABC/"]);
   return Response.json([{id:"42",ownerUsername:"sample",text:"Hello"}]);
 });
 const res=await worker.fetch(req(),{APIFY_TOKEN:"test-key"});
 assert.deepEqual((await res.json()).rows,[{id:"42",username:"sample",text:"Hello",timestamp:"",parent_id:""}]);
});
