import {readFile,writeFile,mkdir} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
const assets={};
for(const [name,type] of Object.entries({"index.html":"text/html","studio.css":"text/css","studio.mjs":"text/javascript","data.mjs":"text/javascript","icon.svg":"image/svg+xml"})){
  assets[name]={body:await readFile("public/"+name,"utf8"),type};
}
const api=stripTypeScriptTypes(await readFile("src/instagram.ts","utf8"));
await mkdir("dist/server",{recursive:true});
await writeFile("dist/server/index.js",api+'\n'+await readFile('src/public-comments.js','utf8')+'\nconst assets='+JSON.stringify(assets)+';\n'+await readFile("src/worker.js","utf8"));
