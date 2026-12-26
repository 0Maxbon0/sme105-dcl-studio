import test from "node:test";
import assert from "node:assert/strict";
import { collector, explore, mergeRuns, eligible } from "../js/discovery.js";
import { arrivalSpread, sensorFreshness } from "../js/live-dashboard.js";
test("wire-relative arrival spread excludes backfill and requires independent samples",()=>{
  const series=[0,1,2,3].map(t=>({t,receivedAt:100000+1000*t+t*20}));
  assert.equal(arrivalSpread(series.slice(1)),null);
  assert.equal(arrivalSpread([...series,{t:4,receivedAt:108000,recovered:true}]),60);
});
test("decoder drops unfinished words when a gap is recorded",()=>{
  const d=createCartDecoder(ALL_LIVE_MAP);
  d.pushRx(200,0); d.discontinuity(); d.pushRx(300,0);
  assert.equal(d.snapshot().pending.length,1);
  assert.equal(d.snapshot().mode,null);
});
import { createCartDecoder } from "../js/cart.js";
import { ALL_LIVE_MAP } from "../js/pids.js";

test("one, two or simultaneous samples age out. Saved and recovered are historical",()=>{
  for(const times of [[0],[0,1],[1,1,1]]) {
    const data=times.map(receivedAt=>({receivedAt}));
    assert.equal(sensorFreshness(data,{active:true,now:60000}).state,"stale");
    assert.equal(sensorFreshness(data,{active:false,now:60000}).state,"historical");
  }
  assert.equal(sensorFreshness([{receivedAt:50,recovered:true}],{active:true,now:52}).state,"historical");
});

test("a corrupt map or streaming mode cannot authorize samples",()=>{
  for(const [a,b] of [[0,0],[16,0],[0,16],[16,16]]) {
    const d=createCartDecoder(ALL_LIVE_MAP);
    function word(t,lo,i=0,x=0){
      d.pushRx(t,lo,0,true);
      d.pushRx(t+1020,((((lo&15)^(lo>>4)^i^10)<<4)|i)^x,0,true);
    }
    for(const [start,mode,x] of [[0,65,a],[360000,33,b]])for(let f=0;f<16;f++){
      const u=start+22500*f;
      d.pushRx(u,0);d.pushRx(u+1020,0);word(u+2500,0,f);
      if(f===4)word(u+5000,mode,0,x);
      if(mode===33&&f>0)word(u+7500,220);
    }
    const result=d.finish();
    assert.equal(result.rows.length,a||b?0:11);
    assert.ok(result.rows.every(r=>r.recovered));
    assert.equal(result.parityRejects,Number(!!a)+Number(!!b));
  }
});

test("archive analysis isolates switches, paired samples and incomplete run boundaries",async()=>{
  const item={id:"a",ended:1,variant:"ALL",verdict:{valid:true,status:"VALID"}};
  let rows=[];
  for(let i=0;i<20;i++)rows.push([i/4,"N",i,4*i],[i/4,"ITP",2*i,2*i],[i/4,"BITMAP_1",i%2?32:0,0]);
  const result=await explore(item,async()=>new Blob([rows.join("\n")]));
  const partial=await explore({...item,id:"b",manualComplete:true,verdict:{valid:false,status:"INCOMPLETE"}},async()=>new Blob([rows.join("\n")]));
  const merged=mergeRuns([result,partial]);
  const flags=merged.find(x=>x.key.endsWith("BITMAP_1"));
  assert.equal(flags.valid,1);
  assert.deepEqual(flags.bits[5],{up:20,down:18});
  assert.equal(merged.find(x=>x.key.endsWith("ITP")).links.get("N +").count,1);
  assert.equal(eligible({...item,source:"simulation"}),false);
  assert.equal(eligible({...item,verdict:{status:"FAILED"}}),false);
  assert.equal(await explore(item,async()=>new Blob(),()=>true),null);
  await assert.rejects(explore(item,async()=>new Blob(["2,N,0,0\n1,N,0,0"])),/reversed/);
});

test("constant and widely separated channels never yield candidate correlations",()=>{
  const c=collector();
  for(let i=0;i<25;i++){
    c.add("RPM",i,2*i,"N"); c.add("near",30,2*i); c.add("far",2*i,2*i+1);
  }
  assert.ok(c.finish().every(r=>!r.links.length));
});
