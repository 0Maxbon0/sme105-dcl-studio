import test from "node:test";
import assert from "node:assert/strict";
import {createCartDecoder} from "../js/cart.js";
import {createController} from "../js/controller.js";
import {SMART_MAP, SMART_PIDS, pidSetForVariant, rowsToCsv} from "../js/pids.js";
import {dashboardChannels} from "../js/dashboard-layout.js";
import {EXPECTED_HELLO,EXPECTED_PINS,parseLine} from "../js/protocol.js";
import {instrumentsFor} from "../js/cluster.js";
import {putNumber} from "../js/number-motion.js";
import {createRecording} from "../js/recording.js";
import "fake-indexeddb/auto";

const status="STATUS SME105_USB_BRIDGE_V1 read_used=0 transport_lost=0 out_overflow=0 usb_skipped=0 armed=NONE stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fault=0 live_all=1 rx_batch=1 dash=1 smart=1 pad_evidence=2 fw=38";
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
function frames(count=4,base=100000,reload=-1) {
  const blocks=[];
  for(let b=0;b<count;b++) for(let fid=0;fid<16;fid++){
    const t=(base+(16*b+fid)*22500)>>>0, bytes=[];
    const add=(slot,arr)=>arr.forEach((byte,i)=>bytes.push({byte,t:(t+slot*2500+i*1042)>>>0}));
    add(0,[0,0]);add(1,word((fid<<8)|0x21));
    if(fid===4)add(2,word(0x600|(b===0||b===reload?0x41:0x21)));
    if(b>0 && b!==reload && fid>0){
      add(3,word(800+fid));add(4,word(960+fid));add(5,word([800,0,98,220][(fid-1)%4]));
    }
    blocks.push({fid,b,t,bytes});
  }
  return blocks;
}
function batch({t,bytes},seq){
  return "RXB t_us="+t+" seq_start="+seq+" data="+bytes.map(e=>e.byte.toString(16).padStart(2,"0").toUpperCase()).join("")+" dt="+bytes.map(e=>(e.t-t)>>>0).join(",");
}
test("SMART fails closed before ARM on old, missing or changed capabilities",()=>{
  for(const invalid of [status.replace("fw=38","fw=37"),status.replace("smart=1",""),status.replace("rx_batch=1","rx_batch=0"),status.replace("pad_evidence=2","")]){
    const {c,sent}=makeController();c.handleLine(invalid);
    assert.equal(c.requestVehicle("SMART").ok,false);
    c.handleLine(status);assert.equal(c.requestVehicle("SMART").ok,true);c.handleLine(invalid);
    assert.ok(!sent.includes("ARM_SMART"));assert.ok(!sent.includes("READ_SMART"));
  }
});
test("SMART acquires once with full v2 evidence and rejects incorrect or incomplete maps",()=>{
  for(const map of ["SMART sent=45 verified=45","ALL sent=45 verified=45","SMART sent=45 verified=44"]){
    const {c,sent}=makeController();
    assert.equal(c.requestVehicle("SMART").ok,true);
    c.handleLine(status);assert.equal(sent.at(-1),"ARM_SMART");
    c.handleLine("EVENT read_armed variant=SMART valid_ms=15000 no_tx_yet=1");
    assert.equal(sent.at(-1),"READ_SMART");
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
    assert.equal(result.verdict.valid,map==="SMART sent=45 verified=45",JSON.stringify(result.verdict));
    assert.equal(result.pids.N.samples.length,5+7+7);
    assert.equal(sent.filter(x=>x==="READ_SMART").length,1);
  }
});
test("batched SMART recording exports all raw and CSV rows across flush boundaries",async()=>{
  const rec=await createRecording("SMART"), decoder=createCartDecoder(SMART_MAP),lines=[];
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

test("SMART fixed schedule covers 29 channels with no reload gap",()=>{
  assert.equal(pidSetForVariant("SMART"),SMART_MAP);
  assert.equal(SMART_PIDS.length,30);
  const decoder=createCartDecoder(SMART_MAP);
  for(const f of frames(12))for(const e of f.bytes)decoder.pushRx(e.t,e.byte);
  const got=decoder.finish();
  assert.equal(Object.keys(got.pids).length,29);
  for(const [name,n,max] of [["N",7,67500],["VS",7,67500],["ITP",3,135000],["LOAD",3,135000],["ECT",1,360000],["VBAT",1,360000]]){
    const rows=got.pids[name].samples;
    const dt=rows.slice(1).map((s,i)=>Math.round((s.t-rows[i].t)*1e6));
    assert.equal(Math.max(...dt),max);
    assert.equal(dt.slice(-n).reduce((a,b)=>a+b),360000);
  }
});

test("simulated 41H reload consumes one block before 21H readings resume",()=>{
  // A->B swaps the auxiliary column only. Gauge slots are identical.
  const alternate=SMART_MAP.map((r,i)=>[r[0],r[1],SMART_MAP[i?1+i%15:0][2]]);
  for(const pid of [1,24]){
    const times=[];
    for(const f of frames(8,100000,4)){
      const map=f.b<4?SMART_MAP:alternate;
      if(f.bytes.length>=10 && map[f.fid][0]===pid) times.push(f.t);
    }
    assert.equal(Math.max(...times.slice(1).map((t,i)=>t-times[i])),427500);
  }
});
