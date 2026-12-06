(function(root){
  'use strict';
  const key=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  function summarize(days,now=new Date()){
    const daily=new Map();for(const d of days){const v=daily.get(d.date)||{tokens:0,requests:0};v.tokens+=Number(d.input||0)+Number(d.output||0)+Number(d.cache||0)+Number(d.cacheCreate||0);v.requests+=Number(d.requests||0);daily.set(d.date,v);}
    const active=[...daily].filter(([,v])=>v.tokens>0).map(([date])=>date).sort();
    let longest=0,run=0,previous=null;
    for(const date of active){const d=new Date(date+'T12:00:00');const yesterday=new Date(d);yesterday.setDate(d.getDate()-1);run=previous===key(yesterday)?run+1:1;longest=Math.max(longest,run);previous=date;}
    let current=0;const day=new Date(now);day.setHours(12,0,0,0);while(daily.get(key(day))?.tokens>0){current++;day.setDate(day.getDate()-1);}
    return {total:[...daily.values()].reduce((n,d)=>n+d.tokens,0),peak:Math.max(0,...[...daily.values()].map(d=>d.tokens)),activeDays:active.length,current,longest};
  }
  function compact(value){
    const n=Number(value);if(!Number.isFinite(n)||n<0)return '0';
    for(const [unit,scale] of [['T',1e12],['B',1e9],['M',1e6],['K',1e3]]){
      if(n<scale)continue;
      const amount=n/scale;let rounded=Number(amount.toFixed(2));
      // 未达到下一级阈值时，避免四舍五入显示为 1000K 等形式。
      if(amount<1000&&rounded>=1000)rounded=999.99;
      return `${rounded}${unit}`;
    }
    return n.toLocaleString();
  }
  function fmtUsd(value){
    const n=Number(value);if(!Number.isFinite(n)||n<0)return '--';
    if(n>0&&n<0.005)return '<$0.01';
    if(n<10)return `$${n.toFixed(2)}`;
    if(n<100)return `$${n.toFixed(1)}`;
    if(n>=1000)return `$${(n/1000).toFixed(2).replace(/\.?0+$/,'')}K`;
    return `$${Math.round(n)}`;
  }
  function groupModels(list,granularity,splitFn){
    const map=new Map();
    for(const m of (list||[])){
      if(!(m?.tokens>0))continue;
      const parts=typeof splitFn==='function'?splitFn(m.name):{baseName:m.name,effort:null,displayName:m.name};
      const useEffort=granularity==='effort'&&parts.effort;
      const key=useEffort?`${parts.baseName}::${parts.effort}`:parts.baseName;
      const cur=map.get(key)||{name:useEffort?parts.displayName:parts.baseName,baseName:parts.baseName,effort:useEffort?parts.effort:null,tokens:0,requests:0,usd:0,savedUsd:0,priced:false};
      cur.tokens+=m.tokens||0;cur.requests+=m.requests||0;cur.usd+=m.usd||0;cur.savedUsd+=m.savedUsd||0;cur.priced=cur.priced||!!m.priced;
      map.set(key,cur);
    }
    return [...map.values()].sort((a,b)=>b.tokens-a.tokens);
  }
  const ns=root[Symbol.for('agy.kit')]||root;
  const api={summarize,compact,dateKey:key,fmtUsd,groupModels};if(typeof module==='object'&&module.exports)module.exports=api;else ns.__AGY_KIT_USAGE__=api;
})(typeof window==='object'?window:globalThis);
