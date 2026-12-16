// Small-instance reference implementations, deliberately independent of model output.
import {strict as assert} from "node:assert";
const count=(n,f)=>Array.from({length:n},(_,i)=>f(i));
const sum=a=>a.reduce((x,y)=>x+y,0);
const yn=b=>b?"YES":"NO";
const gcd=(a,b)=>b?gcd(b,a%b):a;
const rev=s=>[...s].reverse().join("");
const ones=n=>n.toString(2).split("1").length-1;
const MOD=1000000007;
function distances(graph,start){
  const d=graph.map(()=>-1), queue=[start]; d[start]=0;
  for(const i of queue) for(const j of graph[i]) if(d[j]<0){ d[j]=d[i]+1; queue.push(j); }
  return d;
}
export function reference(id,input) {
  const tokens=input.trim().split(/\s+/);
  let i=0;
  const word=()=>tokens[i++];
  const num=()=>Number(word());
  const arr=n=>count(n,num);
  const lines=(n,f)=>count(n,f).join("\n");
  const range=a=>a.slice(num()-1,num());
  const multiple=f=>lines(num(),f);
  const solve=()=>{
    switch(id){
      case "71A": return multiple(()=>{const s=word();return s.length>10?s[0]+String(s.length-2)+s.at(-1):s;});
      case "231A": return sum(count(num(),()=>Number(sum(arr(3))>=2)));
      case "266B": {
        const [n,t]=arr(2);let s=word();assert.equal(s.length,n);
        for(let j=0;j<t;j++)s=s.replaceAll("BG","GB");
        return s;
      }
      case "50A": return Math.floor(num()*num()/2);
      case "580A": {
        const a=arr(num());let best=1;
        for(let l=0;l<a.length;l++)for(let r=l+1;r<a.length && a[r]>=a[r-1];r++)best=Math.max(best,r-l+1);
        return best;
      }
      case "318A": {
        const [n,k]=arr(2),odd=Math.ceil(n/2);return k<=odd?2*k-1:2*(k-odd);
      }
      case "337A": {
        const n=num(),a=arr(num());
        return Math.min(...a.flatMap(x=>a.filter(y=>a.filter(z=>x<=z&&z<=y).length>=n).map(y=>y-x)));
      }
      case "118A": return [...word().toLowerCase()].filter(c=>!"aeiouy".includes(c)).map(c=>"."+c).join("");
      case "1690D": return multiple(()=>{
        const [n,k]=arr(2),s=word();return Math.min(...count(n-k+1,j=>s.slice(j,j+k).split("W").length-1));
      });
      case "1374B": return multiple(()=>{
        let n=num(),a=0,b=0;
        while(n%2===0){a++;n/=2;}
        while(n%3===0){b++;n/=3;}
        return n!==1||a>b?-1:b*2-a;
      });
      case "313B": {
        const s=word();return multiple(()=>{const part=range(s);return sum([...part].map((c,j)=>Number(c===part[j+1])));});
      }
      case "230B": return multiple(()=>{
        const n=num(),r=Math.sqrt(n);
        if(!Number.isInteger(r)||r<2)return "NO";
        for(let j=2;j*j<=r;j++)if(r%j===0)return "NO";
        return "YES";
      });
      case "189A": {
        const [n,a,b,c]=arr(4);let best=0;
        for(let x=0;x*a<=n;x++)for(let y=0;x*a+y*b<=n;y++){
          const z=(n-x*a-y*b)/c;if(Number.isInteger(z))best=Math.max(best,x+y+z);
        }
        return best;
      }
      case "327A": {
        const a=arr(num());let best=0;
        for(let l=0;l<a.length;l++)for(let r=l;r<a.length;r++)
          best=Math.max(best,sum(a.map((x,j)=>j>=l&&j<=r?1-x:x)));
        return best;
      }
      case "489B": {
        const a=arr(num()),b=arr(num());
        function match(j,used){
          if(j===a.length)return 0;
          let best=match(j+1,used);
          b.forEach((x,k)=>{if(!(used>>k&1)&&Math.abs(x-a[j])<=1)best=Math.max(best,1+match(j+1,used|1<<k));});
          return best;
        }
        return match(0,0);
      }
      case "466A": {
        const [n,m,a,b]=arr(4);
        return Math.min(...count(Math.ceil(n/m)+1,j=>j*b+Math.max(0,n-m*j)*a));
      }
      case "467B": {
        const [,m,k]=arr(3),a=arr(m),x=num();return a.filter(y=>ones(x^y)<=k).length;
      }
      case "1613C": return multiple(()=>{
        const n=num(),h=BigInt(word()),a=arr(n);
        if(n===1)return String(h);
        for(let k=1;k<=Number(h);k++){
          const times=new Set();
          for(const t of a)for(let j=0;j<k;j++)times.add(t+j);
          if(times.size>=h)return k;
        }
        throw Error("damage");
      });
      case "1472C": return multiple(()=>{
        const a=arr(num());return Math.max(...a.map((_,j)=>{
          let end=j;while(end<a.length)end+=a[end];return end-j;
        }));
      });
      case "1538C": return multiple(()=>{
        const [n,l,r]=arr(3),a=arr(n);
        return sum(a.map((x,j)=>a.slice(j+1).filter(y=>l<=x+y&&x+y<=r).length));
      });
      case "520B": {
        const [n,m]=arr(2),limit=2*Math.max(n,m)+1;
        return distances(count(limit,j=>[j-1,j*2].filter(x=>x>0&&x<limit)),n)[m];
      }
      case "414B": {
        const [n,k]=arr(2);
        const rec=(div,len)=>len?sum(count(Math.floor(n/div),j=>rec(div*(j+1),len-1)))%MOD:1;
        return rec(1,k);
      }
      case "455A": {
        const a=arr(num()),values=[...new Set(a)];let best=0;
        for(let mask=1;mask<(1<<values.length);mask++){
          const chosen=values.filter((_,j)=>mask>>j&1);
          if(!chosen.some(x=>chosen.includes(x+1)))best=Math.max(best,sum(a.filter(x=>chosen.includes(x))));
        }
        return best;
      }
      case "580C": {
        const [n,m]=arr(2),flags=arr(n),g=count(n,()=>[]);
        for(let j=1;j<n;j++){const u=num()-1,v=num()-1;g[u].push(v);g[v].push(u);}
        function dfs(v,p,path){
          path+=flags[v];
          if(v&&g[v].length===1)return Number(!path.includes("1".repeat(m+1)));
          return sum(g[v].filter(x=>x!==p).map(x=>dfs(x,v,path)));
        }
        return dfs(0,-1,"");
      }
      case "706C": {
        const n=num(),cost=arr(n),a=count(n,word);let best=Infinity;
        for(let mask=0;mask<1<<n;mask++){
          const b=a.map((s,j)=>mask>>j&1?rev(s):s);
          if(b.every((s,j)=>!j||s>=b[j-1]))best=Math.min(best,sum(cost.filter((_,j)=>mask>>j&1)));
        }
        return best===Infinity?-1:best;
      }
      case "295A": {
        const [n,m,k]=arr(3),a=arr(n),ops=count(m,()=>arr(3));
        for(let q=0;q<k;q++)for(const [l,r,d] of range(ops))for(let j=l-1;j<r;j++)a[j]+=d;
        return a.join(" ");
      }
      case "371C": {
        const recipe=word(),stock=arr(3),price=arr(3),money=num();
        const need=[..."BSC"].map(c=>recipe.split(c).length-1);
        let k=0;
        while(sum(need.map((x,j)=>Math.max(0,x*(k+1)-stock[j])*price[j]))<=money)k++;
        return k;
      }
      case "550A": return yn(/AB.*BA|BA.*AB/.test(word()));
      case "1324D": {
        const n=num(),a=arr(n),b=arr(n);let total=0;
        for(let j=0;j<n;j++)for(let k=0;k<j;k++)if(a[j]+a[k]>b[j]+b[k])total++;
        return total;
      }
      case "1519D": {
        const n=num(),a=arr(n),b=arr(n);let best=0;
        for(let l=0;l<n;l++)for(let r=l;r<n;r++)
          best=Math.max(best,sum(a.map((x,j)=>(j<l||j>r?x:a[l+r-j])*b[j])));
        return best;
      }
      case "466C": {
        const a=arr(num());let total=0;
        for(let l=1;l<a.length;l++)for(let r=l+1;r<a.length;r++){
          const x=sum(a.slice(0,l));if(x===sum(a.slice(l,r))&&x===sum(a.slice(r)))total++;
        }
        return total;
      }
      case "339D": {
        const [n,m]=arr(2),a=arr(2**n);
        return lines(m,()=>{
          a[num()-1]=num();
          let b=a;
          for(let j=0;j<n;j++)b=count(b.length/2,k=>j%2?b[2*k]^b[2*k+1]:b[2*k]|b[2*k+1]);
          return b[0];
        });
      }
      case "427C": {
        const n=num(),cost=arr(n),g=count(n,()=>[]),m=num();
        for(let j=0;j<m;j++)g[num()-1].push(num()-1);
        const d=g.map((_,v)=>distances(g,v));
        const left=new Set(g.keys());let total=0,ways=1;
        for(const x of left){
          const group=[...left].filter(y=>d[x][y]>=0&&d[y][x]>=0);
          const best=Math.min(...group.map(y=>cost[y]));
          total+=best;ways=ways*group.filter(y=>cost[y]===best).length%MOD;
          for(const y of group)left.delete(y);
        }
        return total+" "+ways;
      }
      case "161D": {
        const [n,k]=arr(2),g=count(n,()=>[]);
        for(let j=1;j<n;j++){const u=num()-1,v=num()-1;g[u].push(v);g[v].push(u);}
        return sum(g.map((_,j)=>distances(g,j).filter(x=>x===k).length))/2;
      }
      case "276D": {
        const l=BigInt(word()),r=BigInt(word());let best=0n;
        for(let x=l;x<=r;x++)for(let y=x;y<=r;y++)if((x^y)>best)best=x^y;
        return String(best);
      }
      case "459D": {
        const a=arr(num());let pairs=0;
        for(let j=0;j<a.length;j++)for(let k=j+1;k<a.length;k++)
          if(a.slice(0,j+1).filter(v=>v===a[j]).length>a.slice(k).filter(v=>v===a[k]).length)pairs++;
        return pairs;
      }
      case "61E": {
        const a=arr(num());
        return sum(a.map((x,j)=>a.slice(0,j).filter(y=>y>x).length*a.slice(j+1).filter(y=>y<x).length));
      }
      case "118D": {
        const [n,m,k,h]=arr(4);
        function rec(a,b,last,run) {
          if(!a&&!b)return 1;
          let total=0;
          if(a&&(last!==1||run<k))total+=rec(a-1,b,1,last===1?run+1:1);
          if(b&&(last!==2||run<h))total+=rec(a,b-1,2,last===2?run+1:1);
          return total%100000000;
        }
        return rec(n,m,0,0);
      }
      case "474D": {
        const [t,k]=arr(2);
        const choose=(n,k)=>{let v=1n;for(let j=1;j<=k;j++)v=v*BigInt(n-j+1)/BigInt(j);return v;};
        return lines(t,()=>{
          const [l,r]=arr(2);let total=0n;
          for(let n=l;n<=r;n++)for(let b=0;b*k<=n;b++)total+=choose(n-b*k+b,b);
          return String(total%BigInt(MOD));
        });
      }
      case "1272E": {
        const a=arr(num()),g=a.map((v,j)=>[j-v,j+v].filter(x=>x>=0&&x<a.length));
        return a.map((x,j)=>{
          const options=distances(g,j).filter((d,k)=>d>=0&&a[k]%2!==x%2);
          return options.length?Math.min(...options):-1;
        }).join(" ");
      }
      case "86D": {
        const [n,q]=arr(2),a=arr(n);
        return lines(q,()=>{const b=range(a);return sum(b.map(x=>x*b.filter(y=>y===x).length));});
      }
      case "617E": {
        const [n,q,k]=arr(3),a=arr(n);
        return lines(q,()=>{
          const b=range(a);let total=0;
          for(let l=0;l<b.length;l++){let x=0;for(let r=l;r<b.length;r++){x^=b[r];if(x===k)total++;}}
          return total;
        });
      }
      case "380C": {
        const s=word();return multiple(()=>{let part=range(s);const lastLength=part.length;while(part.includes("()"))part=part.replaceAll("()","");return lastLength-part.length;});
      }
      case "474F": {
        const a=arr(num());
        return multiple(()=>{const b=range(a);return b.filter(x=>b.some(y=>y%x!==0)).length;});
      }
      case "514C": {
        const [n,m]=arr(2),dict=count(n,word);
        return lines(m,()=>{const s=word();return yn(dict.some(t=>t.length===s.length&&[...s].filter((c,j)=>t[j]!==c).length===1));});
      }
      case "570D": {
        const [n,m]=arr(2),p=[-1,...arr(n-1).map(x=>x-1)],s=word();
        return lines(m,()=>{
          const v=num()-1,h=num(),odd=new Set();
          for(let j=0;j<n;j++){
            const path=[];for(let k=j;k>=0;k=p[k])path.push(k);
            if(path.length===h&&path.includes(v)){if(odd.has(s[j]))odd.delete(s[j]);else odd.add(s[j]);}
          }
          return odd.size<=1?"Yes":"No";
        });
      }
      case "1132F": {
        const n=num(),s=word();assert.equal(s.length,n);
        const memo=new Map([["",0]]);
        function rec(t){
          if(memo.has(t))return memo.get(t);
          let best=t.length;
          for(let l=0;l<t.length;l++)for(let r=l;r<t.length&&t[l]===t[r];r++)
            best=Math.min(best,1+rec(t.slice(0,l)+t.slice(r+1)));
          memo.set(t,best);return best;
        }
        return rec(s);
      }
      case "1370D": {
        const [n,k]=arr(2),a=arr(n);let best=Infinity;
        for(let mask=1;mask<1<<n;mask++)if(ones(mask)===k){
          const b=a.filter((_,j)=>mask>>j&1);
          for(const par of [0,1])best=Math.min(best,Math.max(...b.filter((_,j)=>j%2===par)));
        }
        return best;
      }
      case "1359D": {
        const a=arr(num());let best=0;
        for(let l=0;l<a.length;l++)for(let r=l+1;r<=a.length;r++){
          const b=a.slice(l,r);best=Math.max(best,sum(b)-Math.max(...b));
        }
        return best;
      }
      case "242E": {
        const a=arr(num()),m=num(),out=[];
        for(let t=0;t<m;t++){
          const [op,l,r]=arr(3);
          if(op===1)out.push(sum(a.slice(l-1,r)));
          else {const x=num();for(let j=l-1;j<r;j++)a[j]^=x;}
        }
        return out.join("\n");
      }
      default: throw Error("No reference for "+id);
    }
  };
  const result=String(solve());
  assert.equal(i,tokens.length,id+" did not consume input");
  assert.ok(result.length>0 && !/NaN|undefined|Infinity/.test(result),id);
  return result;
}
