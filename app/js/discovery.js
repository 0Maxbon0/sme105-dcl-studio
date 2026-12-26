/** Offline. Never send bus commands or alter captures / verdicts. */
import { groupStatusBlocks, decodeStatusBlock } from "./cart-status.js";
import { decodePidScanBlocks, decodeDmrBlocks } from "./dmr-decoder.js";
import { parseRawTranscript } from "./frame-inspector.js";
import { parseRecordedSample } from "./recording-review.js";
import { PIDS } from "./pids.js";

const anchors = ["N","DSDRPM","ITP","VBAT","LOAD","ECT","ISCDTY","VS","MAF"];
const switches = new Set(["BITMAP_0","BITMAP_1","FMEM_FLAGS","FMEM_FLAG2"]);
const scan = /^PID_SCAN_(?:[1-5]|NEW)$/;
const ram = /^DMR_RAM[0-3]$/;
const live = /^(?:LIVE[23]?|ALL|DASH|SMART)$/;
const hex = (n,w=2) => n.toString(16).toUpperCase().padStart(w,"0");
const pidByName = new Map(Object.entries(PIDS).map(([pid,[name]]) => [name,Number(pid)]));
const pidKey = id => "PID " + hex(id) + (PIDS[id] ? " · " + PIDS[id][0] : "");
export function eligible(item) {
  return !!item?.ended && (ram.test(item.variant) || scan.test(item.variant) || live.test(item.variant)) &&
    !/^(?:demo|mock|simulation|simulated|replay)$/i.test(item.source || "") &&
    !item.simulated && !["demo","mock","simulation"].includes(item.transport) &&
    !["FAILED","BLOCKED","SIMULATED","BRIDGE_READ_ALREADY_USED"].includes(item.verdict?.status);
}

// Numerically stable paired observations within a single capture.
function pair(p,x,y) {
  p.n++;
  const dx=x-p.x, dy=y-p.y;
  p.x+=dx/p.n; p.y+=dy/p.n;
  p.xx+=dx*(x-p.x); p.yy+=dy*(y-p.y); p.xy+=dx*(y-p.y);
}
export function collector() {
  const rows=new Map(), recent=new Map();
  function add(key,raw,t,name="") {
    let row=rows.get(key);
    if (!row) {
      row={key,min:raw,max:raw,first:raw,last:raw,n:0,changed:0,bits:{},pairs:{},lastT:null};
      rows.set(key,row);
    }
    const delta=t-row.lastT;
    if (row.n && delta>=0 && delta<=1.5 && row.last!==raw) {
      row.changed++;
      if (switches.has(name)) for (let bit=0;bit<12;bit++) {
        const mask=1<<bit;
        if ((raw^row.last)&mask) {
          const b=row.bits[bit]??={up:0,down:0,first:t,last:t};
          b[raw&mask?"up":"down"]++; b.last=t;
        }
      }
    }
    row.n++; row.lastT=t; row.last=raw;
    row.min=Math.min(row.min,raw); row.max=Math.max(row.max,raw);
    // Do not bridge different captures, non-overlapping samples or long gaps.
    for(const [anchor,a] of recent) {
      if (anchor===name || t<a.t || t-a.t>0.55) continue;
      pair(row.pairs[anchor]??={n:0,x:0,y:0,xx:0,yy:0,xy:0},raw,a.raw);
    }
    if (anchors.includes(name)) recent.set(name,{raw,t});
  }
  function finish() {
    return [...rows.values()].map(({pairs,...row})=>{
      const links=Object.entries(pairs).flatMap(([name,p])=>{
        if(p.n<12 || p.xx<=0 || p.yy<=0) return [];
        const r=Math.max(-1,Math.min(1,p.xy/Math.sqrt(p.xx*p.yy)));
        return Math.abs(r)>=0.7?[{name,r,n:p.n}]:[];
      }).sort((a,b)=>Math.abs(b.r)-Math.abs(a.r));
      return {...row,links:links.slice(0,2)};
    });
  }
  return {add,finish};
}

export function exploreRaw(text,variant) {
  const c=collector(), blocks=groupStatusBlocks(parseRawTranscript(text).frames);
  let accepted=0,rejected=0,load=null;
  const isScan=scan.test(variant);
  if(!isScan && !ram.test(variant)) throw Error("Unknown scan profile");
  for (const block of blocks) {
    const mode=decodeStatusBlock(block.frames).currentMode;
    if(mode===(isScan?0x41:0x42)) { load=block; continue; }
    if(mode!==(isScan?0x21:0x22)) { load=null; continue; }
    if(!load || block.frames.length!==16) { rejected++; continue; }
    const t=block.startUs/1e6;
    if(isScan) {
      const d=decodePidScanBlocks({blocks:[load,block]},variant);
      const size=variant==="PID_SCAN_NEW"?52:variant==="PID_SCAN_5"?15:60;
      if(d.pids.length!==size || d.blocks[1].badParityCount || d.blocks[1].samples!==size) { rejected++; continue; }
      // Known values are anchors only within this block. Slots are staggered.
      for(const p of d.pids.sort((a,b)=>Number(!!b.knownName)-Number(!!a.knownName)))
        c.add(pidKey(p.pid),p.lastRaw,t,p.knownName);
    } else {
      const d=decodeDmrBlocks({blocks:[block]},variant);
      if(d.blocks[0].badParityCount || d.values.length!==60 || d.values.some(v=>v.samples!==1)) { rejected++; continue; }
      const bytes=new Map(d.values.map(v=>[v.address,v.lastByte]));
      for(const [addr,raw] of bytes) {
        c.add("RAM "+hex(addr,4),raw,t);
        if(variant==="DMR_RAM1" && [0x102,0x11C,0x132].includes(addr) && bytes.has(addr+1))
          c.add("LE16 "+hex(addr,4),raw+256*bytes.get(addr+1),t);
      }
    }
    accepted++;
  }
  return {rows:c.finish(),accepted,rejected};
}

export async function explore(item,getBlob,cancelled=()=>false) {
  if(!eligible(item)) return null;
  const csv=live.test(item.variant);
  const blob=await getBlob(item.id,csv?"csv":"raw");
  if(cancelled()) return null;
  let result;
  if(csv) {
    const c=collector();
    let previous=-1, count=0, pending="";
    const reader=blob.stream().getReader(), decoder=new TextDecoder();
    try {
      for(;;) {
        if(cancelled()) return null;
        const {value,done}=await reader.read();
        pending+=decoder.decode(value,{stream:!done});
        const lines=pending.split("\n");
        pending=done?"":lines.pop();
        if(pending.length>8192) throw Error("Invalid CSV");
        for(const line of lines) {
          const s=parseRecordedSample(line);
          if(!s) continue;
          if(s.t<previous) throw Error("Recording time reversed");
          previous=s.t;
          c.add(pidKey(pidByName.get(s.name)),s.raw,s.t,s.name);
          if(++count%4096===0) {
            await new Promise(resolve=>setTimeout(resolve,0));
            if(cancelled()) return null;
          }
        }
        if(done) break;
      }
    } finally { await reader.cancel(); }
    result={rows:c.finish(),accepted:count,rejected:0};
  } else {
    if(blob.size>4*1024*1024) throw Error("Use Frame Inspector for this large scan");
    result=exploreRaw(await blob.text(),item.variant);
  }
  if(!result.rows.length) return null;
  return {...result,id:item.id,started:item.started,variant:item.variant,
    valid:item.verdict?.valid===true && !item.sequenceGapCount && !item.sequenceGaps?.length && !item.error,status:item.verdict?.status||"UNKNOWN",source:csv?"Saved CSV":"Raw replay"};
}

// Preserve per-run provenance. Never count transitions across recording boundaries.
export function mergeRuns(runs) {
  const all=new Map();
  for(const run of runs) for(const r of run.rows) {
    let a=all.get(r.key);
    if(!a) {
      a={key:r.key,min:r.min,max:r.max,n:0,changed:0,bits:{},runs:0,valid:0,links:new Map(),observations:[]};
      all.set(r.key,a);
    }
    a.runs++; a.valid+=Number(run.valid); a.n+=r.n; a.changed+=r.changed;
    a.min=Math.min(a.min,r.min); a.max=Math.max(a.max,r.max);
    a.observations.push({id:run.id,variant:run.variant,status:run.status,n:r.n,min:r.min,max:r.max,bits:r.bits});
    for(const [bit,b] of Object.entries(r.bits)) {
      const x=a.bits[bit]??={up:0,down:0};
      x.up+=b.up; x.down+=b.down;
    }
    if(run.valid) for(const p of r.links) {
      const key=p.name+(p.r<0?" −":" +");
      const link=a.links.get(key)||{key,count:0,best:0};
      link.count++; link.best=Math.max(link.best,Math.abs(p.r)); a.links.set(key,link);
    }
  }
  return [...all.values()].sort((a,b)=>a.key.localeCompare(b.key));
}
