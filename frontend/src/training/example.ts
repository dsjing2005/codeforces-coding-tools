import type { Report } from "./progress";

// Static teaching example. It never receives a real review link or enters the queue.
export const example: Report = {
  cases: [{run:"demo", topic:"binary search", skill:"二分查找的边界更新", contest:0, index:"A",
    title:"查找第一个达标的位置", day:"第 1 天", schedule:"complete"}],
  detail: {
    run:"demo", id:"demo", position:1, rating:1200, attempts:3, pending:0, accepted:true,
    choice:"automatic", model:null, statement:"official",
    summary:"首版在中点满足条件时直接排除了它。通过版保留了中点，避免漏掉第一个达标的位置。",
    reason:"要找最左边的可行位置，满足条件的中点仍可能是答案。",
    practice:"每次移动边界前，先判断中点能否成为最终答案。",
    evidence:[{ref:"R1",source:"reflection",text:"我不确定相等时右端点应该移到哪里。"},
      {ref:"C1",line:12,text:"r = mid - 1;"},{ref:"AC1",line:12,text:"r = mid;"}],
    exercises:[
      {id:"a",position:1,contest:0,index:"B",title:"前缀和定位",day:"第 2 天",rating:1200,
        attempts:2,pending:0,matched:true,prior:false,skipped:false,outcome:"accepted",late:false,solvedDay:"第 2 天",
        task:"手算目标恰好等于某个前缀和时的左右边界。",reason:"在相等时检查是否错误跳过可行位置。"},
      {id:"b",position:1,contest:0,index:"C",title:"最小可行容量",day:"第 5 天",rating:1300,
        attempts:1,pending:0,matched:true,prior:false,skipped:false,outcome:"accepted",late:false,solvedDay:"第 5 天",
        task:"用最小可行容量恰好等于中点的例子验证更新条件。",reason:"更换题目背景，检验同一条边界规则。"},
    ],
  },
};
