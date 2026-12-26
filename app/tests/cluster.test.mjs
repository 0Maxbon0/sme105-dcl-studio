import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { instrumentsFor, mountCluster } from "../js/cluster.js";
import { BleTransport } from "../js/ble.js";
import { WifiTransport } from "../js/wifi.js";
function capture(now = 10000) {
  const pids = {};
  for (const [name, pair] of Object.entries({N:[3000,3100],VS:[30,31],LOAD:[41,42],ECT:[89,90],VBAT:[13,13.8],APT:[0,0]})) {
    pids[name] = {samples:pair.map((value,i)=>({value,t:1+i*.31,receivedAt:now-310+i*310}))};
  }
  return { link:"ready",phase:"read",transport:"ble",op:{kind:"live",variant:"ALL",session:{started:true}},
    cart:{snapshot:()=>({pids})},pids };
}
test("unfiltered VS is mph, target is optional, and zero is a valid stationary reading",()=>{
  const s=capture();
  const d=instrumentsFor(s,10000,3000);
  assert.equal(d.speed,31*1.609344);
  assert.equal(d.rpm,3100);
  assert.ok(d.shift);
  for(const threshold of [0,3500,NaN]) assert.equal(instrumentsFor(s,10000,threshold).shift,false);
  s.pids.VS.samples[1].value=0;
  assert.equal(instrumentsFor(s,10000,3000).speed,0);
  assert.equal(instrumentsFor(s,10000,3000).shift,false);
  delete s.pids.VS;
  s.pids.VSBAR={samples:[{value:50,receivedAt:10000}]};
  assert.equal(instrumentsFor(s,10000,3000).speed,null);
});
test("stale, archived, recovered, future, missing, disconnected and replay samples fail closed",()=>{
  for (const change of [s=>s.op.session.replaying=true,s=>s.review={active:true},s=>s.link="reconnecting",
    s=>s.link="disconnected",s=>s.phase="stopping",s=>s.op.kind="other",s=>s.op.session.started=false,
    s=>s.pids.N.samples[1].receivedAt=10001,s=>s.pids.N.samples[1].receivedAt=0,
    s=>s.pids.N.samples[1].value=Infinity,s=>s.pids.N.samples[1].recovered=true]) {
    const s=capture();change(s);
    const d=instrumentsFor(s,10000,3000);
    assert.equal(d.rpm,null);assert.equal(d.shift,false);
  }
  assert.equal(instrumentsFor(capture(),10000,3000,10000).speed,null);
  assert.equal(instrumentsFor(capture(),10951,3000).speed,null);
});
test("no RPM alert during throttle closure, falling RPM, asynchronous, light-load or unstable samples",()=>{
  for (const [name,field,value] of [["APT","value",-1],["LOAD","value",5],["VS","value",19],
    ["N","value",2920],["VS","t",.3],["LOAD","receivedAt",9300]]) {
    const s=capture();s.pids[name].samples[1][field]=value;
    assert.equal(instrumentsFor(s,10000,3000).shift,false);
  }
  const s=capture(); s.transport="demo"; assert.ok(instrumentsFor(s,10000,3000).simulation);
});
test("Wi-Fi carries phone receive time across WebView stalls",()=>{
  const seen=[];
  const w=new WifiTransport({onLine:(...args)=>seen.push(args)});
  w.isCurrentEvent=()=>true; w.reconnecting=false;
  w.receiveLineEvent({line:"RX line",receivedAt:1234});
  w.receiveLineEvent({line:"legacy"});
  assert.deepEqual(seen,[["RX line",1234],["legacy"]]);
});
test("a denied Android BLE priority request cannot stop recording or disconnect",async()=>{
  const priorities=[],updates=[];
  const ble=new BleTransport({});
  ble.nativeDeviceId="fake";ble.nativeBleClient={requestConnectionPriority(id,v){priorities.push(v);throw new Error("unsupported")}};
  ble.nativeConnection={setRecording:async evt=>updates.push(evt.active)};
  await ble.setRecording(true);await ble.setRecording(false);
  assert.deepEqual(priorities,[1,0]);assert.deepEqual(updates,[true,false]);assert.equal(ble.nativeDeviceId,"fake");
});
test("button, orientation, resume freshness, native Back and explicit Stop are independent",()=>{
  const dom=new JSDOM(readFileSync(new URL("../index.html",import.meta.url),"utf8"),{url:"http://localhost/"});
  globalThis.window=dom.window; globalThis.document=dom.window.document;
  const el=id=>document.getElementById(id);
  const panel=el("cluster");
  panel.showModal=()=>{panel.open=true};panel.close=()=>{panel.open=false};
  const modes=[];let stops=0,now=10000; const original=Date.now; Date.now=()=>now;
  let state=capture(now);
  const instance=mountCluster({getState:()=>state,onChange:()=>{},setMode:async mode=>modes.push(mode),stop:()=>stops++});
  try {
    el("cluster-open").click(); assert.equal(instance.active(),true);
    assert.equal(document.querySelector("#ic-rpm .ic-number").textContent,"3100");
    assert.equal(el("ic-preview").hidden,true);
    el("ic-turn").click();
    document.dispatchEvent(new window.Event("visibilitychange"));instance.paint();
    assert.equal(document.querySelector("#ic-rpm .ic-number").textContent,"—");
    now+=500;state=capture(now);instance.paint();
    assert.equal(document.querySelector("#ic-speed .ic-number").textContent,"50");
    window.dispatchEvent(new window.Event("escort-instruments-back"));
    assert.equal(stops,0);assert.deepEqual(modes,["portrait","landscape","off"]);
    el("cluster-open").click();el("ic-stop").click();assert.equal(stops,1);
  } finally {
    if(instance.active()) el("ic-back").click();
    Date.now=original;dom.window.close();delete globalThis.window;delete globalThis.document;
  }
});
