import path from "node:path";
import fs from "node:fs/promises";
import { convertBook } from "../src/conversion/engine.ts";
import { detectBook } from "../src/conversion/detect.ts";

const fixtures = ["sample.pdf","sample.cbz","sample.txt","sample.fb2","frankenstein.epub","frankenstein.mobi","pride-and-prejudice.azw3"];
const outRoot = path.resolve(".probe-out");
await fs.rm(outRoot,{recursive:true,force:true});
for (const name of fixtures) {
  const src = path.resolve("test/fixtures", name);
  const dir = path.join(outRoot, name.replace(/\W+/g,"_"));
  const t0=Date.now();
  try {
    const det = await detectBook(src,name);
    const opts = { imageFormat: "jpeg" as const, width: 1000, quality: 85, grayscale: false, pageRange: "", output: "library" as const, keepPages: true, zip: true };
    const res = await convertBook({jobId:"probe",sourcePath:src,sourceName:name,format:det.format,workDir:path.join(dir,"work"),outputDir:path.join(dir,"pages"),zipPath:path.join(dir,"out.zip"),options:opts,maxPages:4000,maxTextChars:4000000}, (p)=>{ if(p.current && p.current%20===0) console.log("  progress",name,p.percent+"%") }, ()=>false);
    console.log(name, "->", det.format, JSON.stringify(res), "ms", Date.now()-t0);
  } catch(e) { console.log(name, "ERROR", e instanceof Error ? e.stack : e); }
}
