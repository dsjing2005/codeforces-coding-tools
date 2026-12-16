// Offline eligibility checks for already redacted, reconstructed examples.
// No database reader or automated approval. A digest binds review to exact content.
import assert from "node:assert/strict";
import manifest from "../holdout/manifest.cjs";
export function checkCoach(sample,approval){
  const keys=(o,allowed)=>assert.deepEqual(Object.keys(o).sort(),allowed.split(" ").sort());
  keys(sample,"asOf firstAC evidence decision");
  const {asOf,firstAC,evidence,decision}=sample;
  assert.ok(Number.isSafeInteger(asOf)&&asOf>0);
  assert.ok(firstAC===null || (Number.isSafeInteger(firstAC)&&firstAC>0&&firstAC<=asOf));
  assert.ok(approval?.confirmed===true && approval.redacted===true && approval.reconstructed===true);
  assert.equal(approval.digest,manifest.digest(sample));
  assert.ok(Array.isArray(evidence)&&evidence.length>0);
  const refs=new Set();
  let answers=0;
  for(const e of evidence){
    keys(e,"ref text at");
    assert.match(e.ref,/^[CSRA][1-9]\d*$/);
    assert.ok(!refs.has(e.ref));refs.add(e.ref);
    assert.ok(Number.isSafeInteger(e.at)&&e.at>0&&e.at<=asOf);
    if(/^[CS]/.test(e.ref)&&firstAC!==null)assert.ok(e.at<=firstAC);
    if(e.ref.startsWith("A"))assert.ok(++answers<=2);
    assert.ok(typeof e.text==="string" && e.text.trim().length>0);
  }
  keys(decision,"status summary skillKey evidenceRefs skillEvidenceRefs");
  assert.equal(decision.status,"diagnosis");
  assert.ok(typeof decision.summary==="string"&&decision.summary.trim());
  assert.ok(typeof decision.skillKey==="string");
  for(const [list,limit] of [[decision.evidenceRefs,4],[decision.skillEvidenceRefs,3]]){
    assert.ok(Array.isArray(list)&&list.length<=limit&&new Set(list).size===list.length);
    for(const ref of list)assert.ok(refs.has(ref));
  }
  assert.ok(decision.evidenceRefs.length);
  assert.equal(Boolean(decision.skillKey),decision.skillEvidenceRefs.length>0);
  assert.ok(decision.skillEvidenceRefs.every(ref=>decision.evidenceRefs.includes(ref)));
  assert.doesNotMatch(JSON.stringify(sample),/https?:\/\/|[\w.-]+@[\w.-]+\.\w+|sk-[\w-]{8,}|[a-z]:\\\\|authorization|api[_-]?key/i);
}
