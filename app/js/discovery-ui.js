import { eligible, explore, mergeRuns } from "./discovery.js";
import { listRecordings, recordingBlob } from "./recording.js";

export function mountDiscovery(busy, list=listRecordings, read=recordingBlob) {
  const el=id=>document.getElementById(id);
  const root=el("discovery-workspace");
  if(!root || root.dataset.ready) return;
  root.dataset.ready="1";
  const panel=el("discover-results"), status=el("discover-status");
  const start=el("discover-start"), stop=el("discover-stop");
  const source=el("analysis-recording-select"), other=el("compare-second-recording");
  const all=el("discover-all"), changed=el("discover-changed"), filter=el("discover-filter");
  let epoch=0, rows=[], runs=[];
  function line(parent,tag,text) {
    const node=document.createElement(tag);
    node.textContent=text;
    parent.append(node);
    return node;
  }
  const groups={
    idle:new Set(["N","DSDRPM","ISCDTY","ITP","RATCH","APT","VS","VSBAR","ECT","BITMAP_0","BITMAP_1"]),
    fuel:new Set(["N","MAF","ECT","IEGO1","FUELPW1","LAMBSE1","KAMRF1","LOAD","BITMAP_1","VBAT"])
  };
  let focus="all";
  const buttons=root.querySelectorAll("[data-focus]");
  for(const b of buttons) b.onclick=()=>{
    focus=b.dataset.focus; filter.value="";
    for(const btn of buttons) btn.setAttribute("aria-pressed",String(btn===b));
    if(rows.length) render();
  };
  function render() {
    panel.replaceChildren();
    const query=filter.value.toUpperCase().trim();
    const visible=rows.filter(a=>{
      const match=focus==="all" || (focus==="ram" ? /^(RAM|LE16) /.test(a.key) : groups[focus]?.has(a.key.split(" · ")[1]));
      return match && (!changed.checked || a.max!==a.min) && a.key.toUpperCase().includes(query);
    });
    const grid=focus==="ram" && visible.length?line(panel,"div",""):null;
    if(grid) {
      grid.className="address-grid";
      line(grid,"p","Raw bytes · * varies · tap an address to inspect");
    }
    if(!visible.length) line(panel,"p","No matching channels. Clear the filter or include constant values.");
    for(const a of visible) {
      const d=document.createElement("details"); d.className="signal-row";
      if(grid && a.key.startsWith("RAM ")) {
        const cell=line(grid,"button",a.key.slice(4)+(a.min!==a.max?"*":""));
        cell.type="button"; cell.className=a.min!==a.max?"varies":"";
        cell.setAttribute("aria-label",a.key+" · "+a.min+" to "+a.max);
        cell.onclick=()=>{ d.open=true; d.scrollIntoView({block:"nearest"}); };
      }
      const summary=line(d,"summary","");
      line(summary,"strong",a.key);
      line(summary,"span",a.min===a.max?String(a.min):a.min+" – "+a.max);
      line(d,"p",a.n+" raw samples · "+a.changed+" changes within runs · "+a.valid+"/"+a.runs+" valid runs");
      for(const [b,v] of Object.entries(a.bits))
        line(d,"p","Bit "+b+" · ↑ "+v.up+" · ↓ "+v.down+" · function unverified");
      for(const v of a.links.values())
        line(d,"p",(v.count>1?"Repeated candidate · ":"Single-run candidate · ")+v.key+" · max |r| "+v.best.toFixed(2)+" · "+v.count+" valid runs");
      const records=line(d,"div","");
      d.addEventListener("toggle",()=>{
        if(!d.open || records.childNodes.length) return;
        for(const x of a.observations) {
          const record=line(records,"p",x.id.slice(0,19).replace("T"," ")+" · "+x.variant+" · "+x.status+" · "+x.min+" – "+x.max+" ("+x.n+")");
          record.title=x.id;
          for(const [bit,b] of Object.entries(x.bits))
            line(records,"small","Bit "+bit+" · first "+b.first.toFixed(2)+" s · last "+b.last.toFixed(2)+" s ");
        }
      });
      panel.append(d);
    }
  }
  function reset(text) {
    epoch++; rows=[]; runs=[]; panel.replaceChildren();
    start.disabled=false; stop.hidden=true; status.textContent=text;
  }
  stop.onclick=()=>reset("Stopped. No recordings changed.");
  for(const control of [source,other,all]) control?.addEventListener("change",()=>reset("Ready to analyze."));
  changed.onchange=filter.oninput=()=>{if(rows.length)render()};
  start.onclick=async()=>{
    if(busy()) return reset("End the active capture before reviewing history.");
    reset("Opening local recordings…");
    const token=epoch, cancelled=()=>epoch!==token || busy();
    start.disabled=true; stop.hidden=false;
    const ids=[source.value,other?.value].filter(Boolean);
    try {
      const items=(await list()).filter(r=>eligible(r) && (all.checked || ids.includes(r.id)));
      if (!all.checked) items.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));
      if(token!==epoch) return;
      if(!items.length) return reset("Choose a saved Live, PID scan or DMR RAM recording, or select all.");
      let skipped=0;
      const errors=[];
      for(const item of items) {
        if(cancelled()) break;
        status.textContent="Analyzing "+(runs.length+skipped+1)+" / "+items.length;
        try {
          const result=await explore(item,read,cancelled);
          if(cancelled()) break;
          if(result) runs.push(result); else skipped++;
        } catch(error) { skipped++; errors.push(String(error.message)); }
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if(token!==epoch) return;
      if(busy()) return reset("Stopped for live capture.");
      rows=mergeRuns(runs);
      status.textContent=runs.length+" runs · "+runs.filter(r=>!r.valid).length+" unverified · "+
        rows.length+" channels · "+rows.filter(r=>r.min!==r.max).length+" varying · "+
        runs.reduce((n,r)=>n+r.rejected,0)+" rejected blocks · "+skipped+" skipped"+
        (errors.length?" · "+errors[0]:"");
      render();
    } catch(error) { if(epoch===token) reset(error.message); }
    finally { if(token===epoch) { start.disabled=false; stop.hidden=true; } }
  };
}
