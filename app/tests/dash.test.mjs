import test from "node:test";
import assert from "node:assert/strict";
import {createCartDecoder} from "../js/cart.js";
import {createController} from "../js/controller.js";
import {DASH_MAP, DASH_PIDS, pidSetForVariant, rowsToCsv} from "../js/pids.js";
import {dashboardChannels} from "../js/dashboard-layout.js";
import {EXPECTED_HELLO,EXPECTED_PINS,parseLine} from "../js/protocol.js";
import {instrumentsFor} from "../js/cluster.js";
import {putNumber} from "../js/number-motion.js";
import {createRecording} from "../js/recording.js";
import "fake-indexeddb/auto";

const status="STATUS SME105_USB_BRIDGE_V1 read_used=0 transport_lost=0 out_overflow=0 usb_skipped=0 armed=NONE stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fault=0 live_all=1 rx_batch=1 dash=1 pad_evidence=2 fw=37";
function makeController() {
  const sent=[], c=createController({now:()=>1000,send:cmd=>sent.push(cmd)});
  c.onConnected("harness"); c.handleLine("AUTH OK transport=BLE");
  c.handleLine(EXPECTED_HELLO); c.handleLine(EXPECTED_PINS); c.handleLine(status);
  return {c,sent};
}
function word(x) {
  const v=x&255,h=x>>8;
  return [v,(((v&15)^(v>>4)^h^10)<<4)|h];
}
function frames(count=4,base=100000) {
  const blocks=[];
  for(let b=0;b<count;b++) for(let fid=0;fid<16;fid++){
    const t=(base+(16*b+fid)*22500)>>>0, bytes=[];
    const add=(slot,arr)=>arr.forEach((byte,i)=>bytes.push({byte,t:(t+slot*2500+i*1042)>>>0}));
    add(0,[0,0]);add(1,word((fid<<8)|0x21));
    if(fid===4)add(2,word(0x600|(b===0?0x41:0x21)));
    if(b>0 && fid>0){
      add(3,word(800+fid));add(4,word(960+fid));add(5,word([800,0,98,220][(fid-1)%4]));
    }
    blocks.push({fid,b,t,bytes});
  }
  return blocks;
}
function batch({t,bytes},seq){
  return "RXB t_us="+t+" seq_start="+seq+" data="+bytes.map(e=>e.byte.toString(16).padStart(2,"0").toUpperCase()).join("")+" dt="+bytes.map(e=>(e.t-t)>>>0).join(",");
}
test("DASH maps only 15 frames and reserves load, part throttle, coolant and battery",()=>{
  assert.equal(pidSetForVariant("DASH"),DASH_MAP);
  assert.deepEqual(DASH_MAP[0],[0,0,0]);
  for(let i=1;i<=15;i++)assert.deepEqual(DASH_MAP[i],[1,24,[39,14,16,17][(i-1)%4]]);
  assert.deepEqual(DASH_PIDS,[0,1,24,39,14,16,17]);
  assert.deepEqual(dashboardChannels("DASH"),["N","VS","LOAD","APT","ECT","VBAT"]);
});
test("DASH publishes at the second byte, once per slot across uint32 wrap; no pre-map samples",()=>{
  const fast=createCartDecoder(DASH_MAP), legacy=createCartDecoder(DASH_MAP.map(row=>[...row]));
  let firstLatency, now;
  for(const fr of frames(6,0xfff80000)){
    const count=fast.snapshot().totalRows;
    for(const e of fr.bytes){
      now=e.t;
      fast.pushRx(e.t,e.byte,now);legacy.pushRx(e.t,e.byte,now);
      if(firstLatency===undefined && fast.snapshot().totalRows){
        firstLatency=(now-fr.t)>>>0;
        assert.equal(fr.b,1);assert.equal(fr.fid,4);assert.equal(legacy.snapshot().totalRows,0);
      }
    }
    if(fr.b>=2)assert.equal(fast.snapshot().totalRows-count,fr.fid?3:0);
  }
  const got=fast.finish(),reference=legacy.finish();
  assert.equal(firstLatency,8542);
  // Legacy needs a following word to consume the final IW4, even at EOF.
  // DASH must include it exactly once without needing the next header.
  assert.deepEqual(got.rows.slice(0,-1),reference.rows);
  assert.equal(got.rows.at(-1).name,"ECT");
  assert.equal(got.rows.at(-1).raw,98);
  assert.equal(got.totalRows,36+45*4);
  for(const name of ["N","VS"]){
    const rows=got.pids[name].samples.slice(-60);
    const dt=rows.slice(1).map((s,i)=>Math.round((s.t-rows[i].t)*1e6));
    assert.deepEqual([...new Set(dt)],[22500,45000]);
  }
});
test("DASH rejects bad parity and lost partial words; recovered samples cannot drive instruments",()=>{
  const decoder=createCartDecoder(DASH_MAP);
  for (const f of frames(3)) {
    if(f.b===1&&f.fid===8)f.bytes[5].byte^=16;
    for(const e of f.bytes)decoder.pushRx(e.t,e.byte,1000,true);
  }
  const s=decoder.finish();assert.equal(s.parityRejects,1);assert.equal(s.totalRows,36+45-1);
  const state={link:"ready",phase:"read",cart:decoder,op:{kind:"live",variant:"DASH",session:{started:true}}};
  assert.equal(instrumentsFor(state,1000,3000).rpm,null);
  const partial=createCartDecoder(DASH_MAP);
  for(const f of frames(2)){
    if(f.b===1&&f.fid===4){
      for(const e of f.bytes.slice(0,7))partial.pushRx(e.t,e.byte);
      partial.discontinuity();
      for(const e of f.bytes.slice(7))partial.pushRx(e.t,e.byte);
      break;
    }
    for(const e of f.bytes)partial.pushRx(e.t,e.byte);
  }
  assert.equal(partial.finish().totalRows,0);
});
test("DASH fails closed before ARM on old, missing or changed capabilities",()=>{
  for(const invalid of [status.replace("fw=37","fw=36"),status.replace("dash=1",""),status.replace("rx_batch=1","rx_batch=0"),status.replace("pad_evidence=2","")]){
    const {c,sent}=makeController();c.handleLine(invalid);
    assert.equal(c.requestVehicle("DASH").ok,false);
    c.handleLine(status);assert.equal(c.requestVehicle("DASH").ok,true);c.handleLine(invalid);
    assert.ok(!sent.includes("ARM_DASH"));assert.ok(!sent.includes("READ_DASH"));
  }
});
test("DASH acquires once with full v2 evidence and rejects incorrect or incomplete maps",()=>{
  for(const map of ["DASH sent=45 verified=45","ALL sent=45 verified=45","DASH sent=45 verified=44"]){
    const {c,sent}=makeController();
    assert.equal(c.requestVehicle("DASH").ok,true);
    c.handleLine(status);assert.equal(sent.at(-1),"ARM_DASH");
    c.handleLine("EVENT read_armed variant=DASH valid_ms=15000 no_tx_yet=1");
    assert.equal(sent.at(-1),"READ_DASH");
    c.handleLine("EVENT session=READ_CANDIDATE epoch=1 boot_id=25FF3BD6 session_id=8ED6A1E1");
    let seq=1;
    for(const fr of frames()){
      const line=batch(fr,seq);assert.equal(parseLine(line).events.length,fr.bytes.length);
      c.handleLine(line);seq+=fr.bytes.length;
    }
    for(const [i,w] of ["01B0","FF5F","4196","00A0"].entries())
      c.handleLine(`TX_PAD slot=${i} expected=${w} observed=${w} tx_us=1000 done_us=3089 match=1 evidence=2 epoch=1 boot_id=25FF3BD6 tx_seq=${i+1} block=0 complete=1`);
    c.handleLine("EVENT live_pid_map set="+map);
    c.handleLine(`END reason=15 ro_bytes=${seq-1} ro_lost=0 uart_errors=0 evidence=2 epoch=1 boot_id=25FF3BD6 witness_started=16 witness_verified=16 pad_verified=4 words_started=4 ecu_verified=0 dtc_verified=0 DE=LOW`);
    const result=c.state.lastSession;
    assert.equal(result.verdict.valid,map==="DASH sent=45 verified=45",JSON.stringify(result.verdict));
    assert.equal(result.pids.N.samples.length,42);
    assert.equal(sent.filter(x=>x==="READ_DASH").length,1);
  }
});
test("batched DASH recording exports all raw and CSV rows across flush boundaries",async()=>{
  const rec=await createRecording("DASH"), decoder=createCartDecoder(DASH_MAP),lines=[];
  try{
    let seq=1;
    for(const f of frames(25)){
      const line=batch(f,seq);seq+=f.bytes.length;rec.line(line);lines.push(line);
      for(const e of f.bytes)decoder.pushRx(e.t,e.byte);
    }
    const rows=decoder.finish().rows;
    for(const s of rows)rec.sample(s);
    assert.equal(await (await rec.export("csv")).text(),rowsToCsv(rows));
    assert.equal(await (await rec.export("raw")).text(),lines.join("\n")+"\n");
  } finally {await rec.finish({valid:false,reasons:["test"]});}
});
test("number motion never queues or interpolates and honours reduced motion",()=>{
  const node={textContent:"800",animate:()=>{calls++;return {cancel:()=>cancelled++}}};
  let calls=0,cancelled=0,reduce=false;
  globalThis.document={hidden:false,body:{classList:{contains:()=>reduce}}};
  globalThis.window={};
  try{
    putNumber(node,"1200");putNumber(node,"1496");
    assert.equal(node.textContent,"1496");assert.equal(calls,1);
    reduce=true;putNumber(node,"1500");assert.equal(calls,1);assert.equal(cancelled,1);
    putNumber(node,"—");assert.equal(node.textContent,"—");
  }finally{delete globalThis.document;delete globalThis.window}
});
