// Original small-domain exercises and solutions written for this project.
// One canonical input per valid instance. References use direct enumeration.
const seq=n=>Array.from({length:n},(_,i)=>i);
const strings=alphabet=>seq(6).flatMap(k=>seq(alphabet.length**(k+1)).map(i=>
  seq(k+1).map(j=>alphabet[Math.floor(i/alphabet.length**j)%alphabet.length]).join("")));
const bits=strings("01");
const pairs=seq(12).flatMap(i=>seq(12).map(j=>[i+1,j+1]));
const total=(xs,f)=>xs.reduce((v,x)=>v+Number(f(x)),0);
const program=body=>"#include <iostream>\n#include <string>\nusing namespace std;\nint main() {\n"+
  body.trim().split("\n").map(s=>"    "+s).join("\n")+"\n}\n";
function sample(group,description,input,output,examples,observation,algorithm,proof,time,space,body,cases){
  const [first,...edges]=examples;
  return {group,origin:"project-original-v1",statement:{description,input,output,
    examples:[{input:first[0],output:first[1]}]},
    target:{missing:"",observation,algorithm,proof,time,space,code:program(body),
      boundaries:edges.map(([x,y])=>"输入 "+x+"，预期输出 "+y+"。").join("")},
    edges,cases:cases.map(([i,o])=>[String(i),String(o)])};
}
export const solver=[
  sample("beacon-gap","Count contiguous intervals containing exactly one active beacon, denoted by 1.",
    "A binary word of length n, 1 <= n <= 6.","Print the number of intervals.",
    [["101","4"],["0","0"],["00100","9"]],
    "固定唯一亮灯后，左右端点可独立选择。","记录上一个亮灯和当前亮灯的位置。遇到下一盏亮灯或右哨兵时，累加当前亮灯到两个邻居的距离之积。",
    "相邻亮灯都不能被包含。左端点必须在前灯之后且不超过当前灯，右端点必须从当前灯到后灯之前。每个合法区间有且仅有一盏对应的灯，故恰好计数一次。",
    "O(n)","O(1) 额外空间",
    'string s; cin >> s;\nint a=-1,b=-1,ans=0;\nfor(int i=0;i<=(int)s.size();++i){\n    if(i==(int)s.size() || s[i]==\'1\'){\n        if(b>=0) ans+=(b-a)*(i-b);\n        a=b; b=i;\n    }\n}\ncout << ans;',
    bits.map(s=>[s,total(seq(s.length),i=>total(seq(s.length-i),j=>s.slice(i,i+j+1).split("1").length===2))])),
  sample("dual-chime","Two clocks ring at positive multiples of a and b respectively. During seconds 1 through 60 inclusive, count seconds when exactly one clock rings.",
    "Two integers a b in [1,12].","Print one integer.",[["4 6","15"],["1 1","0"],["1 12","55"]],
    "共同响铃的秒数在两个计数中各出现一次。","用欧几里得算法求最大公约数，得到最小公倍数。分别计算两个倍数计数，再减去两倍公共倍数计数。",
    "同时整除两个周期的时刻恰为最小公倍数的倍数。扣除双重计数后，这些时刻贡献零，单独响铃的时刻贡献一。",
    "O(log(min(a,b)+1))","O(1)",
    'int a,b; cin>>a>>b;\nint x=a,y=b;\nwhile(y){ int z=x%y; x=y; y=z; }\nint l=a/x*b;\ncout<<60/a+60/b-2*(60/l);',
    pairs.map(([a,b])=>[a+" "+b,total(seq(60),i=>((i+1)%a===0)!==((i+1)%b===0))])),
  sample("alternating-dial","A dial must display a word whose neighboring digits always differ. Each operation flips one bit. Find the fewest operations.",
    "A binary word of length n, 1 <= n <= 6.","Print the minimum count.",
    [["00101","1"],["1","0"],["000000","3"]],
    "合法目标仅有两个，且逐位互补。","统计下标从零开始时与 0101… 不同的位数 d，答案取 d 与 n-d 的较小值。",
    "首位确定后，后续每位必须与前一位相反。变为固定目标至少要翻转所有不匹配位，各翻一次即可。两个目标中选择代价较小者最优。",
    "O(n)","O(1) 额外空间",
    'string s; cin>>s;\nint d=0,n=s.size();\nfor(int i=0;i<n;i++) d+=(s[i]-\'0\'!=i%2);\ncout<<(d<n-d?d:n-d);',
    bits.map(s=>[s,Math.min(...bits.filter(t=>t.length===s.length&&!/00|11/.test(t))
      .map(t=>total(seq(s.length),j=>s[j]!==t[j])))])),
  sample("two-lanes","A robot starts at position 0 and must land exactly on n. It can advance 1 or 3 positions. Landing on position b is forbidden. Count ordered routes.",
    "Two integers n b in [1,12]. b may exceed n.","Print the route count.",
    [["4 2","2"],["1 1","0"],["1 2","1"]],
    "最后一步只能从终点前一格或前三格到达。","设 f[0]=1，从左向右计算。禁用格的方案数置零，其余格累加两个合法前驱的方案数。",
    "起点有一条空路线。按最后一步划分到达非禁用格的路线，两组互斥且穷尽。递增计算时前驱已正确统计，故 f[n] 是答案。",
    "O(n)","O(n)",
    'int n,b; cin>>n>>b;\nint f[13]={1};\nfor(int i=1;i<=n;++i) if(i!=b) f[i]=f[i-1]+(i>=3?f[i-3]:0);\ncout<<f[n];',
    pairs.map(([n,b])=>{function walk(i){return i>n||i===b?0:i===n?1:walk(i+1)+walk(i+3);}
      return [n+" "+b,walk(0)];})),
  sample("mirror-erase","Count positions whose deletion leaves a palindrome. The empty word counts as a palindrome. Equal resulting words still count separately.",
    "One word of length n, 1 <= n <= 6, containing only a and b.","Print one integer.",
    [["abba","2"],["a","1"],["aaaaaa","6"]],
    "删除一个位置后，后面的字符在原串中的下标大一。","逐个枚举被删下标 k。用双指针比较剩余串的对称位置，读取下标不小于 k 的字符时偏移一格。",
    "映射后的下标按原顺序覆盖全部保留字符。所有对称字符相等当且仅当余串为回文。每个下标只枚举一次，空串自然通过。",
    "O(n²)","O(1) 额外空间",
    'string s; cin>>s;\nint n=s.size(),ans=0;\nfor(int k=0;k<n;k++){\n    bool ok=true;\n    for(int i=0,j=n-2;i<j;i++,j--) if(s[i+(i>=k)]!=s[j+(j>=k)]) ok=false;\n    ans+=ok;\n}\ncout<<ans;',
    strings("ab").map(s=>[s,total(seq(s.length),i=>{const t=s.slice(0,i)+s.slice(i+1);return t===[...t].reverse().join("");})])),
  sample("staircase-grid","Count pairs of positive integers (x,y) with x <= a, y <= b and x + 2y <= 12.",
    "Two integers a b in [1,12].","Print the pair count.",
    [["3 5","14"],["12 12","30"],["1 1","1"]],
    "每个固定的 x 对应一段从 1 开始的可行 y。","枚举 x，计算 floor((12-x)/2)，取它和 b 中较小的值后累加。",
    "由不等式可得 y 的两个上界，且 x 不超过 12，所以较小上界非负。每列的正整数个数等于该上界，各列没有交集。",
    "O(a)","O(1)",
    'int a,b; cin>>a>>b;\nint ans=0;\nfor(int x=1;x<=a;x++){\n    int top=(12-x)/2;\n    ans+=(top<b?top:b);\n}\ncout<<ans;',
    pairs.map(([a,b])=>[a+" "+b,total(seq(a),x=>total(seq(b),y=>x+1+2*(y+1)<=12))])),
  sample("suffix-maxima","Scan a binary signal from left to right. Count positions whose digit is at least every digit to its right. Include the final position.",
    "One binary word of length n from 1 to 6.","Print the count.",
    [["0100","3"],["1","1"],["000001","1"]],
    "从右向左维护已经扫描部分的最大值。","最大字符先设成 0。逆序访问每一位，若当前字符不小于最大字符，就计数并更新最大字符。",
    "处理一位之前，记录值是右侧最大值，空后缀用最小可能字符代替。比较恰好判断当前位是否合法，更新后保持同一性质。",
    "O(n)","O(1) 额外空间",
    'string s; cin>>s;\nchar top=\'0\'; int ans=0;\nfor(int i=int(s.size())-1;i>=0;--i) if(s[i]>=top){top=s[i];++ans;}\ncout<<ans;',
    bits.map(s=>[s,total(seq(s.length),i=>[...s.slice(i+1)].every(c=>c<=s[i]))])),
  sample("stable-bins","Sort a binary word into nondecreasing order using the fewest swaps of neighboring digits.",
    "One nonempty binary word, length n at most 6.","Print the minimum number of swaps.",
    [["1010","3"],["0","0"],["111000","9"]],
    "每个在零左侧的一都要与它交换位置。","从左向右统计已经遇到的一的个数。遇到零就把该个数加到答案中。",
    "一次相邻交换至多消除一个逆序对，故逆序对数是下界。依次把每个零向左移过前面的一，每步消除一对且得到有序串，达到下界。",
    "O(n)","O(1) 额外空间",
    'string s; cin>>s;\nint ones=0,ans=0;\nfor(char c:s){if(c==\'1\') ++ones; else ans+=ones;}\ncout<<ans;',
    bits.map(s=>{const q=[s],d=new Map([[s,0]]);
      for(const t of q){
        if(!t.includes("10"))return [s,d.get(t)];
        for(let i=0;i+1<t.length;i++){
          const v=t.slice(0,i)+t[i+1]+t[i]+t.slice(i+2);
          if(!d.has(v)){q.push(v);d.set(v,d.get(t)+1);}
        }
      }
    })),
  sample("cycle-seats","Seats numbered 0 through n-1 form a circle. Starting at 0, repeatedly advance k seats clockwise. How many distinct seats are visited?",
    "Two integers n k from 1 to 12.","Print one count.",
    [["12 8","3"],["1 12","1"],["11 11","1"]],
    "第一次回到起点的步数等于不同座位数。","用欧几里得算法求 g=gcd(n,k)，输出 n/g。",
    "走 t 步回到零等价于 n 整除 tk。约去公因数后 n/g 与 k/g 互质，最小正 t 是 n/g。若更早有重复座位，步数差就能更早回到零，矛盾。",
    "O(log(min(n,k)+1))","O(1)",
    'int n,k; cin>>n>>k;\nint a=n,b=k;\nwhile(b){int r=a%b; a=b; b=r;}\ncout<<n/a;',
    pairs.map(([n,k])=>[n+" "+k,new Set(seq(n).map(i=>i*k%n)).size])),
  sample("tile-squares","Count all axis-aligned squares of positive integer side length whose corners are lattice points inside or on an a by b grid of unit cells.",
    "Two integers a b in [1,12].","Print the count.",
    [["2 3","8"],["1 1","1"],["12 12","650"]],
    "同一边长的正方形由左下角唯一确定。","从 1 枚举边长 k 到两边的较小值，累加 (a-k+1)(b-k+1)。",
    "横坐标有 a-k+1 个选择，纵坐标有 b-k+1 个选择。两者独立，枚举边长后所有合法正方形恰好统计一次。",
    "O(min(a,b))","O(1)",
    'int a,b; cin>>a>>b;\nint ans=0;\nfor(int k=1;k<=a && k<=b;++k) ans+=(a-k+1)*(b-k+1);\ncout<<ans;',
    pairs.map(([a,b])=>[a+" "+b,total(seq(a),x=>total(seq(b),y=>Math.min(a-x,b-y)))])),
  sample("binary-index","Consider nonempty binary words ordered by length, then lexicographically with 0 before 1. Find the one-based rank of the given word. Leading zeros matter.",
    "One binary word of length n, 1 <= n <= 6.","Print the rank.",
    [["010","9"],["0","1"],["111111","126"]],
    "在原串前补一个一，就把长度和同长度内的偏移同时编码了。","从整数 1 开始，每读一位就乘二再加该位，最后减一。",
    "长度小于 n 的非空词共有 2^n-2 个。同长度内零起算偏移为原串的二进制值 v，所以排名是 2^n+v-1。按位递推得到的正是 2^n+v。",
    "O(n)","O(1) 额外空间",
    'string s; cin>>s;\nint x=1;\nfor(char c:s) x=2*x+(c-\'0\');\ncout<<x-1;',
    bits.map(s=>[s,1+bits.filter(t=>t.length<s.length||(t.length===s.length&&t<s)).length])),
  sample("strict-records","Select nonempty subsequences of a binary sequence. Count the choices of indices for which every selected digit after the first strictly exceeds the previous one.",
    "A binary word of length n between 1 and 6.","Print the number of choices.",
    [["0011","8"],["0","1"],["111000","6"]],
    "严格递增的二进制子序列最多含两位。","每个位置贡献一个单元素序列。扫描时统计左侧零的数量，每遇到一就累加该数量。",
    "长度二只能是零在前、一在后。每对在右端点处恰好统计一次，加上全部单点便覆盖所有合法选择。",
    "O(n)","O(1) 额外空间",
    'string s; cin>>s;\nint zeros=0,ans=s.size();\nfor(char c:s){if(c==\'0\') ++zeros; else ans+=zeros;}\ncout<<ans;',
    bits.map(s=>[s,total(seq(1<<s.length).slice(1),m=>{
      const a=[...s].filter((_,i)=>m>>i&1);return a.every((c,i)=>!i||a[i-1]<c);
    })]))
];
