import "./build.mjs";
import {existsSync} from "node:fs";
if(existsSync(".env")) process.loadEnvFile(".env");
import http from "node:http";
const {default:worker}=await import("./dist/server/index.js");
const port=Number(process.env.PORT||4173);
http.createServer(async(req,res)=>{
  try {
    const init={method:req.method,headers:req.headers};
    if(!["GET","HEAD"].includes(req.method)){init.body=req;init.duplex="half";}
    const result=await worker.fetch(new Request("http://127.0.0.1:"+port+req.url,init),process.env);
    for(const [key,value] of result.headers) res.setHeader(key,value);
    if(result.headers.getSetCookie().length) res.setHeader("Set-Cookie",result.headers.getSetCookie());
    res.writeHead(result.status);res.end(Buffer.from(await result.arrayBuffer()));
  } catch {res.writeHead(500);res.end("Request failed");}
}).listen(port,"127.0.0.1",()=>console.log("Reelfolio at http://127.0.0.1:"+port));
