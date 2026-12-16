import assert from "node:assert/strict";

export const seed=20261214;
export const groups=["cf-4a-dev","wide-sum","large-pairs"];
// Independent references: enumerate partitions, accumulate exact BigInt,
// and sort equal runs before computing combinations.
function answer(group,a) {
  if(group===groups[0]) {
    for(let i=2;i<a[0];i+=2) if((a[0]-i)%2===0) return "YES";
    return "NO";
  }
  if(group===groups[1]) return String(a.reduce((s,n)=>s+BigInt(n),0n));
  assert.equal(group,groups[2]);
  const b=a.slice().sort((x,y)=>x-y);
  let pairs=0;
  for(let i=0,j;i<b.length;i=j) {
    j=i+1;
    while(j<b.length && b[j]===b[i]) j++;
    pairs+=(j-i)*(j-i-1)/2;
  }
  return String(pairs);
}
export function verifyReferences() {
  for(let w=1;w<=100;w++) assert.equal(answer(groups[0],[w]),w>=4 && w%2===0?"YES":"NO");
  // Cross-check the grouped formula against a quadratic enumerator.
  for(let n=1;n<=7;n++) for(let mask=0;mask<3**n;mask++) {
    const a=Array.from({length:n},(_,i)=>1+Math.floor(mask/3**i)%3);
    let brute=0;
    for(let i=0;i<n;i++) for(let j=0;j<i;j++) brute+=Number(a[i]===a[j]);
    assert.equal(answer(groups[2],a),String(brute));
    assert.equal(answer(groups[1],a),String(a.reduce((x,y)=>x+y)));
  }
  assert.equal(answer(groups[1],Array(200000).fill(1000000000)),"200000000000000");
  assert.equal(answer(groups[2],Array(200000).fill(1)),"19999900000");
}
export function* suite(entry) {
  const {group,statement,checks}=entry;
  const watermelon=group===groups[0], sum=group===groups[1];
  let state=seed;
  const rand=n=>((state=(Math.imul(1664525,state)+1013904223)>>>0)%n);
  for(const [kind,items] of [["sample",statement.examples.map(x=>[x.input,x.output])],["boundary",checks]]) {
    for(const [input,expected] of items) {
      const a=input.trim().split(/\s+/).map(Number);
      if(!watermelon) assert.equal(a.shift(),a.length);
      assert.equal(answer(group,a),expected);
      yield {kind,input,expected};
    }
  }
  if(watermelon) {
    for(let w=1;w<=100;w++) yield {kind:"exhaustive",input:String(w),expected:answer(group,[w])};
    return;
  }
  const make=(kind,a)=>({kind,input:a.length+"\n"+a.join(" "),expected:answer(group,a)});
  yield make("boundary",[sum?0:1]);
  yield make("boundary",[1000000000]);
  for(let i=0;i<32;i++) {
    const n=1+rand(160);
    const a=Array.from({length:n},()=>sum ? rand(1000000001) : 1+rand(i%2 ? 9 : 1000000000));
    yield make("random",a);
  }
  yield make("stress",Array(200000).fill(sum?1000000000:1));
  yield make("stress",Array.from({length:200000},(_,i)=>sum?i%2*1000000000:i+1));
}
