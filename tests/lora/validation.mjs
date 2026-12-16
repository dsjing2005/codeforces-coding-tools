import assert from "node:assert/strict";
import tasks from "./validation.json" with {type:"json"};
import manifest from "../holdout/manifest.cjs";

export const seed=20261215;
const seq=n=>Array.from({length:n},(_,i)=>i);
const lines=(...items)=>items.map(a=>Array.isArray(a)?a.join(" "):a).join("\n");
function smallCases(id){
  let s=parseInt(manifest.digest([seed,id]).slice(0,8),16);
  const int=n=>1+Math.floor((s=(Math.imul(s,1664525)+1013904223)>>>0)/2**32*n);
  const array=(n,m)=>seq(n).map(()=>int(m));
  if(id==="791A")return seq(10).flatMap(y=>seq(y+1).map(x=>lines([x+1,y+1])));
  return seq(28).map(i=>{
    const n=int(8);
    switch(id){
      case "160A":return lines(n,array(n,100));
      case "158B":return lines(n,array(n,4));
      case "1352C":return lines(3,[2,1],[int(12)+1,int(50)],[int(13)+1,int(60)]);
      case "279B":return lines([n,int(40)],array(n,18));
      case "1201C":{const m=2*(i%3)+1;return lines([m,int(6)],array(m,12));}
      case "295B":{
        const p=seq(n).map(x=>x+1);
        for(let k=n;k>1;k--){const j=int(k)-1;[p[k-1],p[j]]=[p[j],p[k-1]];}
        return lines(n,...seq(n).map(a=>seq(n).map(b=>a===b?0:int(100))),p);
      }
      case "888E":return lines([n,int(50)],array(n,90));
      case "1433F":{const r=int(3),m=int(4);return lines([r,m,int(8)],...seq(r).map(()=>array(m,30)));}
      case "609E":{
        const k=int(4)+1,e=[];
        for(let u=1;u<=k;u++)for(let v=u+1;v<=k;v++)
          if(v===u+1||int(3)>1)e.push([u,v,int(20)]);
        return lines([k,e.length],...e);
      }
    }
    throw Error(id);
  });
}

// Small instances only. No optimized solution is provided to the evaluated model.
function reference(id,input){
  const t=input.split(/\s+/).map(Number);
  const num=()=>t.shift(),arr=k=>t.splice(0,k);
  const n=num(),a=seq(n);
  const sum=v=>v.reduce((x,y)=>x+y,0);
  const set=(v,mask)=>v.filter((_,i)=>mask>>i&1);
  switch(id){
    case "791A":{let x=n,y=num(),i=0;while(x<=y){x*=3;y*=2;i++;}return i;}
    case "160A":return Math.min(...seq(1<<n).map(m=>set(t,m)).filter(v=>sum(v)*2>sum(t)).map(v=>v.length));
    case "158B":{
      let best=n;
      function search(i,cars){
        if(cars.length>=best)return;
        if(i===n){best=cars.length;return;}
        for(let j=0;j<cars.length;j++)if(cars[j]+t[i]<=4){
          cars[j]+=t[i];search(i+1,cars);cars[j]-=t[i];
        }
        search(i+1,[...cars,t[i]]);
      }
      search(0,[]);return best;
    }
    case "1352C":return a.map(()=>{const d=num();let k=num(),x=0;while(k){if(++x%d)k--;}return x;}).join("\n");
    case "279B":{
      const budget=num();let best=0;
      for(const i of a)for(let j=i+1;j<=n;j++)if(sum(t.slice(i,j))<=budget)best=Math.max(best,j-i);
      return best;
    }
    case "1201C":{
      const k=num();let best=0;
      function search(i,left){
        if(i===n){best=Math.max(best,[...t].sort((x,y)=>x-y)[n>>1]);return;}
        for(let j=0;j<=left;j++){t[i]+=j;search(i+1,left-j);t[i]-=j;}
      }
      search(0,k);return best;
    }
    case "295B":{
      const w=a.map(()=>arr(n)),order=t.map(x=>x-1);
      return a.map(i=>{
        const rest=order.slice(i),d=w.map(row=>row.slice());
        for(const k of rest)for(const u of rest)for(const v of rest)
          d[u][v]=Math.min(d[u][v],d[u][k]+d[k][v]);
        return sum(rest.map(u=>sum(rest.map(v=>d[u][v]))));
      }).join(" ");
    }
    case "888E":{const m=num();return Math.max(...seq(1<<n).map(mask=>sum(set(t,mask))%m));}
    case "1433F":{
      const m=num(),k=num();let best=0;
      for(const mask of seq(1<<(n*m))){
        const cells=set(seq(n*m),mask);
        if(a.some(i=>cells.filter(j=>Math.floor(j/m)===i).length>m/2))continue;
        const v=sum(cells.map(j=>t[j]));if(v%k===0)best=Math.max(best,v);
      }
      return best;
    }
    case "609E":{
      const m=num(),edges=seq(m).map(()=>arr(3)),best=Array(m).fill(Infinity);
      for(const mask of seq(1<<m)){
        const keep=set(seq(m),mask);
        if(keep.length!==n-1)continue;
        const visited=new Set([1]);
        for(const u of visited)for(const i of keep){
          const [x,y]=edges[i];if(x===u)visited.add(y);if(y===u)visited.add(x);
        }
        if(visited.size===n){
          const cost=sum(keep.map(i=>edges[i][2]));
          for(const j of keep)best[j]=Math.min(best[j],cost);
        }
      }
      return best.join("\n");
    }
  }
  throw Error(id);
}
export function validation(){
  assert.equal(manifest.digest(tasks),"ec3a495a1829cce8ae05880d5ff6ef9e7151d9e77eedb5b693df2d2d9ad3cce0");
  return tasks.map(({id,rating,family,...statement})=>{
    const samples=statement.examples.map(e=>e.input);
    const inputs=[...new Set([...samples,...smallCases(id)])];
    assert.ok(inputs.length>=21);
    const cases=inputs.slice(0,id==="791A"?55:21).map(input=>[input,String(reference(id,input))]);
    for(const {input,output} of statement.examples)assert.equal(String(reference(id,input)),output,id);
    assert.ok(cases.every(([,v])=>!/(undefined|Infinity|NaN)/.test(v)));
    return {id,rating,family,statement,cases};
  });
}
