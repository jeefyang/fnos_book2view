import path from "node:path";
import fs from "node:fs/promises";
import { convertBook } from "../src/conversion/engine.ts";
const src="D:/my/_b2v_probe/samples/roy.cbr";
const dir=path.resolve(".probe-cbr"); await fs.rm(dir,{recursive:true,force:true});
const t0=Date.now();
try {
  const res=await convertBook({jobId:"cbr",sourcePath:src,sourceName:"roy.cbr",format:"cbr",workDir:path.join(dir,"work"),outputDir:path.join(dir,"pages"),zipPath:path.join(dir,"out.zip"),options:{imageFormat:"jpeg",width:900,quality:80,grayscale:false,pageRange:"",output:"library",keepPages:true,zip:true},maxPages:400,maxTextChars:4000000},()=>{},()=>false);
  console.log("CBR OK",res,"ms",Date.now()-t0);
} catch(e){ console.log("CBR ERROR", e instanceof Error ? e.stack : e); }
