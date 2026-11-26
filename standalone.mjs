import {readFile,writeFile,mkdir} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
const read=path=>readFile(path,"utf8");
const [html,css,data,ui,icon,api]=await Promise.all(["public/index.html","public/studio.css","public/data.mjs","public/studio.mjs","public/icon.svg","src/instagram.ts"].map(read));
const controller=ui.replace(/^import .*\n/,"").replace('const r=await fetch("/api/ig/"+path,{cache:"no-store",...opts});','const req=new Request("https://reelfolio.local/api/ig/"+path,opts); const handler=req.method==="POST"?POST:GET; const r=await handler(req,{params:{action:path}},{});').replace('Instagram sign-in hasn’t been configured for this site. To load live comments, use a token from your Meta developer app.','This standalone edition connects directly to Instagram with a user access token from your Meta developer app.');
const js=[stripTypeScriptTypes(api),data,controller].join("\n");
const standalone=html.replaceAll('"/icon.svg"','"data:image/svg+xml;base64,'+Buffer.from(icon).toString("base64")+'"').replace('href="/"','href="#"').replace('sent to the site to read your data from Meta','sent directly to Meta').replace('<link rel="stylesheet" href="/studio.css">',()=>'<style>'+css+'</style>').replace('<script type="module" src="/studio.mjs"></script>',()=>'<script type="module">'+js+'</script>');
await mkdir("dist",{recursive:true});await writeFile("dist/Reelfolio.html",standalone);
