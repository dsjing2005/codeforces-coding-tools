import assert from "node:assert/strict";
import manifest from "./manifest.cjs";
import boundary from "./boundary.json" with {type:"json"};
import {reference} from "./reference.mjs";

export const seed=20261214;
const list=(n,f)=>Array.from({length:n},(_,j)=>f(j));
const lines=(...rows)=>rows.map(r=>Array.isArray(r)?r.join(" "):String(r)).join("\n");
function generator(id) {
  // Each problem owns a stream, independent of iteration order or model success.
  let state=parseInt(manifest.digest([seed,id]).slice(0,8),16)||1;
  function int(min,max) {
    assert.ok(min<=max);
    state^=state<<13;state^=state>>>17;state^=state<<5;
    return min+Math.floor((state>>>0)/2**32*(max-min+1));
  }
  const rnd=(n,a=1,b=10)=>list(n,()=>int(a,b));
  const str=(n,abc="abc")=>list(n,()=>abc[int(0,abc.length-1)]).join("");
  const interval=(n,min=1)=>{const l=int(1,n-min+1);return [l,int(l+min-1,n)];};
  const parents=n=>list(n-1,j=>int(1,j+1));
  const tree=n=>parents(n).map((p,j)=>[p,j+2]);
  const unit=f=>lines(4,...list(4,f));
  return ()=>{
    const n=int(3,14),q=int(3,8);
    const ranges=()=>list(q,()=>interval(n));
    switch(id){
      case "71A":return lines(n,...list(n,()=>str(int(1,100))));
      case "231A":return lines(n,...list(n,()=>rnd(3,0,1)));
      case "266B":return lines([n,int(1,n)],str(n,"BG"));
      case "50A":return lines([int(1,n),n]);
      case "580A":return lines(n,rnd(n));
      case "318A":return lines([n,int(1,n)]);
      case "337A":return lines([int(2,n),n],rnd(n,4,30));
      case "118A":return str(n,"baAYcDtEuy")+"B";
      case "1690D":return unit(()=>lines([n,int(1,n)],str(n,"WB")));
      case "1374B":return lines(6,...rnd(3,1,300),...list(3,()=>2**int(0,6)*3**int(0,9)));
      case "313B":return lines(str(n,"#."),q,...list(q,()=>interval(n,2)));
      case "230B":return lines(12,[...rnd(6,1,500),...rnd(6,1,100).map(x=>x*x)]);
      case "189A":{const a=int(1,10);return lines([a*int(1,7),a,...rnd(2)]);}
      case "327A":return lines(n,rnd(n,0,1));
      case "489B":return lines(6,rnd(6),6,rnd(6));
      case "466A":return lines(rnd(4,1,1000));
      case "467B":return lines([n,q,int(1,n)],...rnd(q+1,1,2**n-1));
      case "1613C":return unit(()=>{let x=0;return lines([n,int(1,100)],list(n,()=>x+=int(1,15)));});
      case "1472C":return unit(()=>lines(n,rnd(n,1,n)));
      case "1538C":return unit(()=>lines([n,...interval(20)],rnd(n)));
      case "520B":return lines(rnd(2,1,100));
      case "414B":return lines([n,int(1,6)]);
      case "455A":return lines(n,rnd(n));
      case "580C":return lines([n,Math.min(n,int(1,4))],rnd(n,0,1),...tree(n));
      case "706C":{
        const k=int(2,8),words=list(k,()=>str(int(1,4)));
        if(int(0,1))words.sort();
        return lines(k,rnd(k,0,1000000000),...words.map(s=>int(0,1)?s:[...s].reverse().join("")));
      }
      case "295A":return lines([n,q,n],rnd(n,0,100),...list(q,()=>[...interval(n),int(0,100)]),...list(n,()=>interval(q)));
      case "371C":return lines(str(n,"BSC"),rnd(3),rnd(3),int(1,500));
      case "550A":return str(n,"AABBC");
      case "1324D":return lines(n,rnd(n),rnd(n));
      case "1519D":return lines(n,rnd(n,1,10000),rnd(n,1,10000));
      case "466C":return lines(n,rnd(n,-2,2));
      case "339D":return lines([3,q],rnd(8,0,255),...list(q,()=>[int(1,8),int(0,255)]));
      case "427C":{
        const edges=[];
        for(let a=1;a<=n;a++)for(let b=1;b<=n;b++)if(a!==b&&int(1,5)===1)edges.push([a,b]);
        return lines(n,rnd(n,0,4),edges.length,...edges);
      }
      case "161D":return lines([n,int(1,5)],...tree(n));
      case "276D":{const l=int(1,500);return lines([l,l+int(0,60)]);}
      case "459D":return lines(n,rnd(n,1,4));
      case "61E":{
        const a=list(n,j=>j+1);
        for(let j=n-1;j>0;j--){const k=int(0,j);[a[j],a[k]]=[a[k],a[j]];}
        return lines(n,a);
      }
      case "118D":return lines([...rnd(2,1,7),...rnd(2,1,4)]);
      case "474D":return lines([q,int(1,10)],...list(q,()=>interval(40)));
      case "1272E":return lines(n,rnd(n,1,n));
      case "86D":return lines([n,q],rnd(n,1,5),...ranges());
      case "617E":return lines([n,q,int(0,7)],rnd(n,0,7),...ranges());
      case "380C":return lines(str(n,"()"),q,...ranges());
      case "474F":return lines(n,rnd(n,1,8),q,...ranges());
      case "514C":return lines([n,q],...list(n+q,()=>str(int(1,4))));
      case "570D":return lines([n,q],parents(n),str(n),...list(q,()=>[int(1,n),int(1,Math.min(n,4))]));
      case "1132F":return lines(q,str(q));
      case "1370D":return lines([n,int(2,n)],rnd(n));
      case "1359D":return lines(n,rnd(n,-30,30));
      case "242E":return lines(n,rnd(n,0,1000000),q,...list(q,j=>j%2?[1,...interval(n)]:[2,...interval(n),int(1,1000000)]));
      default: throw Error("Missing generator "+id);
    }
  };
}

export function suite(task) {
  const {id,statement}=task;
  const [input,expected]=boundary[id];
  const tests=[...statement.examples.map(e=>({kind:"sample",input:e.input,expected:e.output})),{kind:"boundary",input,expected}];
  for(const t of tests)assert.equal(reference(id,t.input),t.expected,id+" "+t.kind);
  const generate=generator(id);
  return tests.concat(list(16,()=>{
    const input=generate();
    return {kind:"random",input,expected:reference(id,input)};
  }));
}
export function verify() {
  manifest.verify();
  assert.equal(Object.keys(boundary).length,manifest.tasks.length);
  const all=manifest.tasks.map(suite);
  assert.deepEqual(all,manifest.tasks.map(suite));
  return manifest.digest(all);
}
