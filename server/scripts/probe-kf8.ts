import { initKf8File } from "@lingo-reader/mobi-parser";
import fs from "node:fs";
import path from "node:path";

const src = process.argv[2] || "test/fixtures/pride-and-prejudice.azw3";
const dir = path.resolve(".probe-kf8"); fs.rmSync(dir,{recursive:true,force:true}); fs.mkdirSync(dir,{recursive:true});
const b = await initKf8File(src, dir);
const spine=b.getSpine();
const show=(tag)=>console.log(tag, fs.readdirSync(dir), fs.readdirSync(dir,{recursive:true}).length);
show("after init");
for(const [i,item] of spine.entries()){ const ch=b.loadChapter(item.id); if(i<3||i>spine.length-3) console.log(i, ch?.html?.length, ch?.css?.length); await new Promise(r=>setTimeout(r,30)); }
show("after chapters");
await new Promise(r=>setTimeout(r,1500)); show("after wait");
b.destroy(); show("after destroy");
const all=fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name));
console.log("files",all.length,all.slice(0,10));
