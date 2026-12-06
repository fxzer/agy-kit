(function () {
  'use strict';
  const ns=window[Symbol.for('agy.kit')]||window;
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
  const n=value=>Number(value||0).toLocaleString();
  const {summarize,compact,dateKey,fmtUsd,groupModels}=ns.__AGY_KIT_USAGE__||window.__AGY_KIT_USAGE__;
  const getPricing=()=>ns.__AGY_KIT_PRICING__||window.__AGY_KIT_PRICING__||null;
  // 等间距日期使用单调三次插值，拐点切线归零，避免曲线超出相邻日期的真实用量。
  function smoothTrendPath(points){
    const slopes=points.slice(1).map(([x,y],i)=>(y-points[i][1])/(x-points[i][0]));
    const tangents=points.map((_,i)=>{
      if(i===0)return slopes[0];if(i===points.length-1)return slopes.at(-1);
      const a=slopes[i-1],b=slopes[i];return a*b>0?2*a*b/(a+b):0;
    });
    return `M${points[0].join(',')}`+points.slice(1).map(([x,y],i)=>{
      const [px,py]=points[i],dx=(x-px)/3;
      return ` C${px+dx},${py+dx*tangents[i]} ${x-dx},${y-dx*tangents[i+1]} ${x},${y}`;
    }).join('');
  }
  const RANGE_LABELS={today:'今日',7:'近 7 天',30:'近 30 天',all:'全部'};
  class ReportsPanel {
    constructor(host){
      this.host=host;this.range=7;this.rhythmTab='heatmap';this.rankMode='models';this.modelGranularity='base';this.rankExpanded=false;this.subTab='overview';this.quotaGroups=[];this.estimatePanel=null;this.estimateData=null;this.suspended=false;this.alive=true;
    }
    mount(){
      this.root=document.createElement('section');this.root.id='agy-kit-reports';
      this.root.innerHTML='<div data-report-body class="text-sm text-muted-foreground"></div>';
      this.host.appendChild(this.root);this.setModules((ns.__AGY_KIT_STORE__||window.__AGY_KIT_STORE__).config.modules);
    }
    get body(){return this.root.querySelector('[data-report-body]');}
    setModules(modules){
      this.modules=modules;
      if(this.active==='history'&&modules.history===false){
        this.request?.abort();this.clearCharts();this.body.textContent='此功能已关闭，可在偏好设置中开启。';
      }
    }
    show(tab,options={}){
      this.suspend();this.suspended=false;this.root.hidden=tab==='modules';
      if(Array.isArray(options.quotaGroups))this.quotaGroups=options.quotaGroups;
      if(options.estimateData!==undefined)this.estimateData=options.estimateData;
      if(options.subTab==='estimate'||options.subTab==='overview')this.subTab=options.subTab;
      if(tab==='usage'){
        if(this.subTab==='estimate')this.loadEstimate();
        else this.loadHistory();
      }
    }
    suspend(){this.suspended=true;this.request?.abort();this.clearCharts();this.estimatePanel?.destroy();this.estimatePanel=null;}
    renderSubShell(innerHtml){
      const subBtns=[['overview','用量总览'],['estimate','满额估算']].map(([val,text])=>{
        const active=this.subTab===val;
        return `<button type="button" data-usage-subtab="${val}" aria-pressed="${active}" class="rounded-full px-2.5 py-0.5 text-xs cursor-pointer transition-colors" style="border:0;background:${active?'var(--background)':'transparent'};color:${active?'var(--foreground)':'var(--muted-foreground)'};box-shadow:${active?'var(--glass-shadow,0 1px 2px rgba(0,0,0,.12))':'none'}">${text}</button>`;
      }).join('');
      return `<div style="display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div role="group" aria-label="统计视图切换" class="flex rounded-full p-0.5 bg-secondary">${subBtns}</div>
          ${this.subTab==='overview'?`<button type="button" data-copy-report class="rounded-full px-2.5 py-0.5 text-xs cursor-pointer transition-colors shrink-0" style="border:1px solid var(--border);background:var(--background);color:var(--foreground);font-size:0.6875rem">复制汇总</button>`:''}
        </div>
        ${innerHtml}
      </div>`;
    }
    bindSubTabs(){
      for(const b of this.body.querySelectorAll('[data-usage-subtab]')){
        b.onclick=()=>{
          const next=b.dataset.usageSubtab;
          if(next===this.subTab)return;
          this.subTab=next;
          if(next==='estimate')this.loadEstimate();
          else this.loadHistory();
        };
      }
    }
    async loadEstimate(){
      this.active='estimate';
      if(this.modules.history===false){this.body.innerHTML=this.renderSubShell('<div class="agy-kit-section-card text-xs text-muted-foreground">使用统计已关闭，可在偏好设置中开启。</div>');this.bindSubTabs();return;}
      this.request?.abort();this.clearCharts();
      this.request=new AbortController();const signal=this.request.signal;
      this.body.innerHTML=this.renderSubShell('<div data-agy-est-host></div>');
      this.bindSubTabs();
      const estHost=this.body.querySelector('[data-agy-est-host]');
      const EstCtor=ns.__AGY_KIT_QUOTA_ESTIMATE_PANEL__||window.__AGY_KIT_QUOTA_ESTIMATE_PANEL__;
      if(!EstCtor||!estHost){estHost&&(estHost.textContent='满额估算模块未就绪');return;}
      this.estimatePanel=new EstCtor(estHost);
      if(this.estimateData)this.estimatePanel.setData(this.estimateData,'');
      else this.estimatePanel.setLoading(true);
      try{
        const sessionMeta=(ns.__AGY_KIT_INSIGHTS__||window.__AGY_KIT_INSIGHTS__)?.collectAllSessionMeta?.()||{};
        const data=await (ns.__AGY_KIT_BRIDGE_CLIENT__||window.__AGY_KIT_BRIDGE_CLIENT__).call('/quota-estimate',{quotaGroups:this.quotaGroups||[],sessionMeta},30000,signal);
        if(!this.alive||signal.aborted)return;
        this.estimateData=data;
        if(typeof this.onEstimateData==='function')this.onEstimateData(data);
        this.estimatePanel.setData(data,'');
      }catch(error){
        if(this.alive&&!signal.aborted)this.estimatePanel.setData(null,error.message);
      }
    }
    async loadHistory(forceReload=false){
      this.active='history';
      if(this.modules.history===false){this.body.innerHTML=this.renderSubShell('<div class="agy-kit-section-card text-xs text-muted-foreground">使用统计已关闭，可在偏好设置中开启。</div>');this.bindSubTabs();return;}
      this.request?.abort();this.request=new AbortController();const signal=this.request.signal;
      const filterKey='global';
      if(!forceReload&&this.data&&this.dataFilterKey===filterKey)this.renderHistory();else this.body.innerHTML=this.renderSubShell(`<div style="display:flex;flex-direction:column;gap:10px">
        <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px">${Array(4).fill('<div class="agy-kit-kpi-card" style="height:54px;opacity:0.55"></div>').join('')}</div>
        <div class="agy-kit-section-card" style="height:170px;justify-content:center;align-items:center;color:var(--muted-foreground);font-size:0.75rem">正在加载客户端使用统计…</div>
        <div class="agy-kit-section-card" style="height:120px;opacity:0.55"></div>
      </div>`);
      this.bindSubTabs();
      try{
        const sessionMeta=(ns.__AGY_KIT_INSIGHTS__||window.__AGY_KIT_INSIGHTS__)?.collectAllSessionMeta?.()||{};
        const data=await (ns.__AGY_KIT_BRIDGE_CLIENT__||window.__AGY_KIT_BRIDGE_CLIENT__).call('/history',{sessionMeta},90000,signal);
        if(!this.alive||signal.aborted)return;
        this.data=data;this.dataFilterKey=filterKey;this.renderHistory();
      }
      catch(error){if(this.alive&&!signal.aborted){this.clearCharts();this.body.textContent=error.message;}}
    }
    getRangeBounds(){
      const now=new Date();now.setHours(12,0,0,0);
      const endKey=dateKey(now);
      if(this.range==='all')return {startKey:'',endKey,label:RANGE_LABELS.all};
      const days=this.range==='today'?1:(Number(this.range)||7);
      const start=new Date(now);start.setDate(start.getDate()-(days-1));
      return {startKey:dateKey(start),endKey,label:RANGE_LABELS[this.range]||`近 ${days} 天`};
    }
    getFilteredData(){
      const data=this.data||{};
      const {startKey,endKey}=this.getRangeBounds();
      const allDaily=data.daily||[];
      if(!startKey){
        return {daily:allDaily,models:data.models||[],projects:data.projects||[],sessions:data.sessions||[]};
      }
      const daily=allDaily.filter(d=>d.date>=startKey&&d.date<=endKey);
      const details=data.dailyDetails;
      if(!details){
        return {daily,models:data.models||[],projects:data.projects||[],sessions:data.sessions||[]};
      }
      const models=new Map(),projects=new Map(),sessions=new Map();
      for(const [date,bucket] of Object.entries(details)){
        if(date<startKey||date>endKey)continue;
        for(const [name,tok] of Object.entries(bucket.models||{})){
          const cur=models.get(name)||{name,tokens:0,requests:0,usd:0,savedUsd:0,priced:false};
          const mc=bucket.modelCosts?.[name];
          cur.tokens+=tok;if(mc){cur.requests+=mc.requests||0;cur.usd+=mc.usd||0;cur.savedUsd+=mc.savedUsd||0;cur.priced=cur.priced||!!mc.priced;}
          models.set(name,cur);
        }
        for(const [name,info] of Object.entries(bucket.projects||{})){
          const cur=projects.get(name)||{name,tokens:0,requests:0,sessionIds:new Set()};
          cur.tokens+=info.tokens||0;cur.requests+=info.requests||0;
          for(const sid of info.sessions||[])cur.sessionIds.add(sid);
          projects.set(name,cur);
        }
        for(const [sid,info] of Object.entries(bucket.sessions||{})){
          const cur=sessions.get(sid)||{id:sid,title:info.title,project:info.project,tokens:0,requests:0};
          cur.tokens+=info.tokens||0;cur.requests+=info.requests||0;
          sessions.set(sid,cur);
        }
      }
      return {
        daily,
        models:[...models.values()].sort((a,b)=>b.tokens-a.tokens),
        projects:[...projects.values()].map(p=>({name:p.name,tokens:p.tokens,requests:p.requests,sessions:p.sessionIds.size})).sort((a,b)=>b.tokens-a.tokens).slice(0,8),
        sessions:[...sessions.values()].sort((a,b)=>b.tokens-a.tokens).slice(0,8)
      };
    }
    renderHistory(){
      this.clearCharts();
      const filtered=this.getFilteredData();
      const metrics=summarize(filtered.daily);
      const globalMetrics=summarize(this.data.daily||[]);
      const {label:rangeLabel}=this.getRangeBounds();
      const totalLabel=this.range==='today'?'今日用量':(this.range==='all'?'累计 Token':`${rangeLabel}用量`);
      const cards=[
        [compact(metrics.total),totalLabel,''],
        [compact(metrics.peak),'单日峰值',''],
        [metrics.activeDays+' 天','活跃天数',''],
        [globalMetrics.current+' 天','当前连续',`最长连续 ${globalMetrics.longest} 天`]
      ];
      const padCard=this.isCompact()?'padding:10px 12px':'padding:16px';
      const rangeBtns=[['today','今日'],[7,'7天'],[30,'30天'],['all','全部']].map(([val,text])=>{
        const active=String(this.range)===String(val);
        return `<button type="button" data-global-range="${val}" aria-pressed="${active}" class="rounded-full px-2.5 py-0.5 text-xs cursor-pointer transition-colors" style="border:0;background:${active?'var(--background)':'transparent'};color:${active?'var(--foreground)':'var(--muted-foreground)'};box-shadow:${active?'var(--glass-shadow,0 1px 2px rgba(0,0,0,.12))':'none'}">${text}</button>`;
      }).join('');
      const rhythmBtns=[['heatmap','热力'],['trend','趋势']].map(([val,text])=>{
        const active=this.rhythmTab===val;
        return `<button type="button" data-rhythm-tab="${val}" aria-pressed="${active}" class="rounded-full px-2 py-0.5 text-xs cursor-pointer transition-colors" style="border:0;background:${active?'var(--background)':'transparent'};color:${active?'var(--foreground)':'var(--muted-foreground)'}">${text}</button>`;
      }).join('');
      const rankBtns=[['models','模型'],['projects','项目'],['sessions','会话']].map(([val,text])=>{
        const active=this.rankMode===val;
        return `<button type="button" data-rank-mode="${val}" aria-pressed="${active}" class="rounded-full px-2 py-0.5 text-xs cursor-pointer transition-colors" style="border:0;background:${active?'var(--background)':'transparent'};color:${active?'var(--foreground)':'var(--muted-foreground)'}">${text}</button>`;
      }).join('');
      const distContent=this.rankMode==='models'?this.renderModels(filtered.models):this.renderRankingsSection(filtered);
      this.body.innerHTML=this.renderSubShell(`<div style="display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div role="group" aria-label="时间筛选范围" class="flex rounded-full p-0.5 bg-secondary">${rangeBtns}</div>
        </div>
        <div data-agy-report-kpis style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px">${cards.map(([value,label,tip])=>`<div class="agy-kit-kpi-card" style="padding:8px 4px"${tip?` title="${esc(tip)}"`:''}><div class="text-muted-foreground truncate" style="font-size:0.65rem">${label}</div><div data-agy-report-kpi-val class="font-mono font-semibold text-foreground tabular-nums whitespace-nowrap" style="font-size:1.05rem;line-height:1.25">${esc(value)}</div></div>`).join('')}</div>
        <section class="rounded-2xl" style="background:color-mix(in srgb,var(--secondary) 50%,var(--background));${padCard}">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
            <h3 class="text-xs text-foreground m-0 font-medium">${this.rhythmTab==='heatmap'?`用量热力 · 近 ${this.isCompact()?24:52} 周`:`每日趋势 · ${this.range==='today'?'含今日近7日对比':rangeLabel}`}</h3>
            <div role="group" aria-label="用量节奏视图" class="flex rounded-full p-0.5 bg-secondary">${rhythmBtns}</div>
          </div>
          <div data-rhythm-body style="min-height:${this.rhythmHeight||156}px;display:flex;flex-direction:column;justify-content:space-between">
            ${this.rhythmTab==='heatmap'?'<div data-heatmap></div>':'<div data-trend style="flex:1;display:flex;flex-direction:column;justify-content:space-between"></div>'}
          </div>
        </section>
        <section class="rounded-2xl" style="background:color-mix(in srgb,var(--secondary) 50%,var(--background));${padCard}" data-agy-rankings>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
            <h3 class="text-xs text-foreground m-0 font-medium">分布排行 · ${esc(rangeLabel)}</h3>
            <div role="group" aria-label="排行维度" class="flex rounded-full p-0.5 bg-secondary">${rankBtns}</div>
          </div>
          ${distContent}
        </section>
        ${this.data.warnings?.length?`<p class="text-xs text-amber-600 m-0">${this.data.warnings.map(esc).join('；')}</p>`:''}
      </div>`);
      this.bindSubTabs();
      if(this.rhythmTab==='heatmap')this.drawHeatmap(filtered);else this.drawTrend(filtered);
      for(const b of this.body.querySelectorAll('[data-global-range]'))b.onclick=()=>{
        const v=b.dataset.globalRange;this.range=(v==='7'||v==='30')?Number(v):v;this.rankExpanded=false;this.renderHistory();
      };
      for(const b of this.body.querySelectorAll('[data-rhythm-tab]'))b.onclick=()=>{this.rhythmTab=b.dataset.rhythmTab;this.renderHistory();};
      for(const b of this.body.querySelectorAll('[data-rank-mode]'))b.onclick=()=>{this.rankMode=b.dataset.rankMode;this.rankExpanded=false;this.renderHistory();};
      for(const b of this.body.querySelectorAll('[data-model-granularity]'))b.onclick=()=>{this.modelGranularity=b.dataset.modelGranularity;this.renderHistory();};
      const expandBtn=this.body.querySelector('[data-rank-expand]');
      if(expandBtn)expandBtn.onclick=()=>{this.rankExpanded=!this.rankExpanded;this.renderHistory();};
      const copyBtn=this.body.querySelector('[data-copy-report]');
      if(copyBtn)copyBtn.onclick=async()=>{
        const md=this.buildMarkdownReport(metrics,filtered,globalMetrics);
        try{if(typeof navigator!=='undefined'&&navigator.clipboard?.writeText)await navigator.clipboard.writeText(md);}catch{}
        copyBtn.textContent='✓ 已复制';
        setTimeout(()=>{if(this.alive&&copyBtn.isConnected)copyBtn.textContent='复制汇总';},1800);
      };
    }
    buildMarkdownReport(metrics,filteredData,globalMetrics){
      const fd=filteredData||this.getFilteredData();
      const gm=globalMetrics||metrics;
      const {label}=this.getRangeBounds();
      const lines=[`## Antigravity 用量统计汇总（${label}）`,'',`- 区间用量：${compact(metrics.total)}`, `- 单日峰值：${compact(metrics.peak)}`, `- 活跃天数：${metrics.activeDays} 天`, `- 当前连续：${gm.current} 天（最长 ${gm.longest} 天）`,''];
      const recent=(fd.daily||[]).slice(-7).reverse();
      if(recent.length){
        lines.push('### 近期日明细','','| 日期 | 总用量 | 请求数 |','| :--- | ---: | ---: |');
        for(const d of recent)lines.push(`| ${d.date} | ${compact((d.input||0)+(d.output||0)+(d.cache||0)+(d.cacheCreate||0))} | ${d.requests||0} |`);
        lines.push('');
      }
      const splitFn=getPricing()?.splitModelEffort;
      const models=groupModels(fd.models,this.modelGranularity,splitFn).filter(m=>m.tokens>0).slice(0,8);
      if(models.length){
        const total=models.reduce((s,m)=>s+m.tokens,0)||1;
        const anyPriced=models.some(m=>m.priced&&m.usd>0);
        lines.push('### 模型用量','',anyPriced?'| 模型 | 用量 | 占比 | 估算费用 |':'| 模型 | 用量 | 占比 |',anyPriced?'| :--- | ---: | ---: | ---: |':'| :--- | ---: | ---: |');
        for(const m of models)lines.push(`| ${m.name} | ${compact(m.tokens)} | ${(m.tokens/total*100).toFixed(1)}% |${anyPriced?` ${m.priced?fmtUsd(m.usd):'--'} |`:''}`);
      }
      const projects=(fd.projects||[]).filter(p=>p.tokens>0).slice(0,5);
      if(projects.length){
        lines.push('','### 项目工作区排行','','| 项目 | 用量 | 会话数 |','| :--- | ---: | ---: |');
        for(const p of projects)lines.push(`| ${p.name} | ${compact(p.tokens)} | ${p.sessions||0} |`);
      }
      return lines.join('\n');
    }
    renderRankingsSection(filteredData){
      const fd=filteredData||this.getFilteredData();
      const mode=this.rankMode==='sessions'?'sessions':'projects';
      const allItems=(mode==='projects'?fd.projects:fd.sessions)||[];
      if(!allItems.some(x=>x.tokens>0)){
        return `<p class="text-xs text-muted-foreground m-0 py-2">所选时间内暂无${mode==='projects'?'项目':'会话'}用量记录</p>`;
      }
      const items=this.rankExpanded?allItems:allItems.slice(0,5);
      const maxTok=Math.max(1,...allItems.map(x=>x.tokens||0));
      const totalTok=allItems.reduce((s,x)=>s+(x.tokens||0),0)||1;
      const accent='var(--primary,var(--link,var(--cta,#5b95f5)))';
      return `<div style="display:flex;flex-direction:column;gap:7px">
        ${items.map((it,idx)=>{
          const pct=Math.round((it.tokens/maxTok)*100);
          const share=(it.tokens/totalTok*100).toFixed(1);
          const label=mode==='projects'?it.name:it.title;
          const sub=mode==='projects'?`${it.sessions||0} 会话 · ${n(it.requests)} 请求`:`${it.project||'未归类'} · ${n(it.requests)} 请求`;
          return `<div title="${esc(label)} · ${esc(sub)}" style="display:flex;flex-direction:column;gap:3px">
            <div style="display:flex;align-items:baseline;justify-content:space-between;gap:6px;font-size:0.72rem">
              <span style="display:flex;align-items:baseline;gap:5px;min-width:0"><span class="font-mono text-muted-foreground" style="font-size:0.65rem">${idx+1}.</span><span class="text-foreground truncate font-medium">${esc(label)}</span><span class="text-muted-foreground truncate shrink-0" style="font-size:0.625rem">${esc(sub)}</span></span>
              <span class="font-mono tabular-nums shrink-0" style="font-size:0.7rem"><strong class="text-foreground font-medium">${compact(it.tokens)}</strong> <span class="text-muted-foreground">(${share}%)</span></span>
            </div>
            <div style="height:3.5px;border-radius:9999px;background:var(--secondary,rgba(120,120,128,.2));overflow:hidden"><div style="width:${pct}%;height:100%;border-radius:9999px;background:${accent}"></div></div>
          </div>`;
        }).join('')}
        ${allItems.length>5?`<button type="button" data-rank-expand class="text-xs text-muted-foreground hover:text-foreground cursor-pointer self-center pt-1" style="border:0;background:transparent">${this.rankExpanded?'收起':`展开全部 (${allItems.length})`}</button>`:''}
      </div>`;
    }
    renderModels(sourceModels){
      const raw=sourceModels||this.data?.models||[];
      const splitFn=getPricing()?.splitModelEffort;
      const hasEffort=Boolean(splitFn&&raw.some(m=>m.tokens>0&&splitFn(m.name).effort));
      const models=groupModels(raw,this.modelGranularity,splitFn);
      if(!models.length)return '<p class="text-xs text-muted-foreground m-0 py-2">所选时间内暂无模型用量</p>';
      if(models.length>8){const rest=models.splice(7);models.push({name:'其他模型',tokens:rest.reduce((s,m)=>s+m.tokens,0),usd:rest.reduce((s,m)=>s+(m.usd||0),0),priced:rest.some(m=>m.priced)});}
      const total=models.reduce((sum,model)=>sum+model.tokens,0),totalUsd=models.reduce((s,m)=>s+(m.usd||0),0),anyPriced=models.some(m=>m.priced&&m.usd>0),circumference=2*Math.PI*80;
      const colors=['#5B8FF9','#34D399','#A78BFA','#FB7185','#FBBF24','#22D3EE','#F472B6','#94A3B8'];
      let offset=0;
      const slices=models.map((model,i)=>{
        const share=model.tokens/total,percent=share<.001?'&lt;0.1%':Number((share*100).toFixed(1))+'%';
        const length=share*circumference,start=offset;offset+=length;
        return {...model,color:colors[i],percent,length,start};
      });
      const compactLayout=this.isCompact();
      const svgStyle=compactLayout?'display:block;width:112px;height:112px;flex:0 0 112px':'display:block;width:100%;max-width:220px;flex:0 1 220px';
      const wrapStyle=compactLayout?'display:flex;align-items:center;gap:14px;flex-wrap:nowrap':'display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:20px 24px;margin-top:18px';
      const granBar=(hasEffort||anyPriced)?`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px">
        <span class="font-mono text-muted-foreground tabular-nums" style="font-size:0.65rem">${anyPriced?`等效费用 ≈ <strong class="text-foreground font-medium">${fmtUsd(totalUsd)}</strong>`:''}</span>
        ${hasEffort?`<div role="group" aria-label="模型统计粒度" class="flex rounded-full p-0.5 bg-secondary">${[['base','按模型'],['effort','按思考档']].map(([v,t])=>{const a=this.modelGranularity===v;return `<button type="button" data-model-granularity="${v}" aria-pressed="${a}" class="rounded-full px-2 py-0.5 cursor-pointer transition-colors" style="border:0;font-size:0.625rem;background:${a?'var(--background)':'transparent'};color:${a?'var(--foreground)':'var(--muted-foreground)'}">${t}</button>`;}).join('')}</div>`:''}
      </div>`:'';
      return `${granBar}<div data-model-usage style="${wrapStyle}">
        <svg viewBox="0 0 220 220" role="img" aria-label="模型 Token 用量占比，合计 ${n(total)} Token" style="${svgStyle}">
          ${slices.map(model=>`<circle data-model-slice cx="110" cy="110" r="80" fill="none" stroke="${model.color}" stroke-width="24" stroke-dasharray="${model.length} ${circumference-model.length}" stroke-dashoffset="${-model.start}" transform="rotate(-90 110 110)"><title>${esc(model.name)}：${n(model.tokens)} Token · ${model.percent}${model.priced?` · ≈${fmtUsd(model.usd)}`:''}</title></circle>`).join('')}
          <text x="110" y="106" text-anchor="middle" fill="var(--foreground)" style="font-size:${compactLayout?'1.35rem':'1rem'};font-weight:600">${compact(total)}</text>
          <text x="110" y="128" text-anchor="middle" fill="var(--muted-foreground)" style="font-size:${compactLayout?'0.9rem':'0.75rem'}">${anyPriced?fmtUsd(totalUsd):'Token'}</text>
        </svg>
        <div role="list" aria-label="各模型用量" style="${compactLayout?'flex:1 1 auto;min-width:0':'flex:1 1 240px;min-width:0'}">${slices.map((model,i)=>`<div role="listitem" title="${esc(model.name)}：${n(model.tokens)} Token${model.priced?` · ≈${fmtUsd(model.usd)}`:''}" style="${compactLayout?`padding:4px 0;${i<slices.length-1?'border-bottom:1px solid color-mix(in srgb,var(--foreground) 6%,transparent);':''}`:`padding:10px 0;${i<slices.length-1?'border-bottom:1px solid color-mix(in srgb,var(--foreground) 8%,transparent);':''}`}">
          ${compactLayout?`<div style="display:flex;align-items:center;gap:5px;font-size:0.6875rem"><span aria-hidden="true" style="flex:none;width:7px;height:7px;border-radius:2px;background:${model.color}"></span><span class="text-foreground truncate" style="min-width:0">${esc(model.effort?model.baseName:model.name)}</span>${model.effort?`<span class="rounded px-1 font-mono shrink-0" style="font-size:0.5625rem;background:color-mix(in srgb,var(--primary,var(--cta,#007acc)) 14%,transparent);color:var(--primary,var(--cta,#007acc))">${esc(model.effort)}</span>`:''}<span class="font-mono text-muted-foreground tabular-nums shrink-0" style="margin-left:auto">${compact(model.tokens)} · ${model.percent}${model.priced?` · ${fmtUsd(model.usd)}`:''}</span></div>`:`<div style="display:flex;align-items:baseline;gap:8px;font-size:0.75rem"><span aria-hidden="true" style="align-self:center;flex:none;width:9px;height:9px;border-radius:3px;background:${model.color}"></span><span class="text-foreground" style="min-width:0;overflow-wrap:anywhere">${esc(model.name)}</span><span style="margin-left:auto;flex:none">${model.percent}</span></div><div style="font-size:0.6875rem;margin:5px 0 0 17px">${compact(model.tokens)} Token${model.priced?` · ≈${fmtUsd(model.usd)}`:''}</div>`}
        </div>`).join('')}</div>
      </div>`;
    }
    isCompact(){return Boolean(this.host?.closest?.('.agy-kit-hud-reports')||this.host?.dataset?.agyHudPane==='usage');}
    dailyMap(list){
      const map=new Map();
      for(const day of (list||this.data?.daily||[])){
        const prev=map.get(day.date)||{date:day.date,input:0,output:0,cache:0,cacheCreate:0,tokens:0,requests:0};
        prev.input+=day.input||0;prev.output+=day.output||0;prev.cache+=day.cache||0;prev.cacheCreate+=day.cacheCreate||0;
        prev.tokens=prev.input+prev.output+prev.cache+prev.cacheCreate;prev.requests+=day.requests||0;
        map.set(day.date,prev);
      }
      return map;
    }
    drawHeatmap(){
      const host=this.body.querySelector('[data-heatmap]'),daily=this.dailyMap(this.data?.daily);
      const compactMode=this.isCompact(),weeks=compactMode?24:52,totalDays=weeks*7;
      const now=new Date();now.setHours(12,0,0,0);
      const start=new Date(now);start.setDate(start.getDate()-start.getDay()-(weeks-1)*7);
      const max=Math.max(1,...[...daily.values()].map(d=>d.tokens));
      const {startKey,endKey}=this.getRangeBounds();
      const months=document.createElement('div');months.style.cssText='position:relative;height:18px;font-size:0.6875rem;margin-bottom:6px';
      const grid=document.createElement('div');grid.setAttribute('aria-label',`过去 ${weeks} 周客户端 Token 热力图`);grid.setAttribute('role','group');grid.style.cssText=`display:grid;grid-template-columns:repeat(${weeks},minmax(0,1fr));grid-template-rows:repeat(7,1fr);grid-auto-flow:column;gap:${compactMode?3:2}px`;
      const heatBase='var(--primary,var(--link,var(--cta,#5b95f5)))';
      let month=-1;
      for(let i=0;i<totalDays;i++){
        const d=new Date(start);d.setDate(start.getDate()+i);const key=dateKey(d),value=daily.get(key)||{tokens:0,requests:0};
        if(i%7===0&&d.getMonth()!==month){month=d.getMonth();const label=document.createElement('span');label.textContent=(month+1)+'月';label.style.cssText=`position:absolute;left:${Math.floor(i/7)/weeks*100}%;${i/7>weeks-4?'transform:translateX(-50%)':''}`;if(i!==0||d.getDate()<=14)months.appendChild(label);}
        const cell=document.createElement(d>now?'span':'button');
        if(d>now)cell.setAttribute('aria-hidden','true');
        else{
          cell.type='button';cell.dataset.heatmapDay=key;cell.tabIndex=key===dateKey(now)?0:-1;
          cell.setAttribute('aria-label',`${key}：${n(value.tokens)} Token · ${n(value.requests)} 次请求`);
        }
        const pct=Math.round((.32+.68*Math.sqrt(value.tokens/max))*100);
        const inRange=!startKey||(key>=startKey&&key<=endKey);
        const dimOpacity=value.tokens&&!inRange?'opacity:0.35;':'';
        cell.style.cssText=`${dimOpacity}aspect-ratio:1 / 1;height:auto;min-height:0;width:100%;align-self:start;box-sizing:border-box;padding:0;border:0;border-radius:${compactMode?3:2}px;min-width:0;cursor:${d>now?'default':'pointer'};background:${d>now?'transparent':value.tokens?`color-mix(in srgb,${heatBase} ${pct}%,transparent)`:'var(--secondary,rgba(120,120,128,.2))'}`;grid.appendChild(cell);
      }
      host.append(months,grid);
      const legend=document.createElement('div');legend.style.cssText='display:flex;justify-content:flex-end;align-items:center;gap:4px;font-size:0.6875rem;margin-top:8px';legend.innerHTML='少 '+[15,35,55,78,100].map(pct=>`<span style="width:10px;height:10px;border-radius:2px;background:color-mix(in srgb,${heatBase} ${pct}%,transparent)"></span>`).join('')+' 多';host.appendChild(legend);
      const measured=Math.round(host.getBoundingClientRect?.().height||host.offsetHeight||0);
      if(measured>0){
        this.rhythmHeight=measured;
        if(host.parentElement?.dataset?.rhythmBody!==undefined)host.parentElement.style.minHeight=`${measured}px`;
      }
      this.bindHeatmap(host,grid,daily);
    }
    bindHeatmap(host,grid,daily){
      this.heatmapEvents=new AbortController();const signal=this.heatmapEvents.signal;
      const show=event=>{
        const cell=event.target.closest('[data-heatmap-day]');if(!cell||!host.contains(cell))return;
        this.showUsageTip(cell,daily.get(cell.dataset.heatmapDay)||{});
      };
      host.addEventListener('pointerover',show,{signal});host.addEventListener('focusin',show,{signal});
      host.addEventListener('pointerout',event=>{
        const cell=event.target.closest('[data-heatmap-day]');
        if(cell===this.usageAnchor&&!cell.contains(event.relatedTarget)&&document.activeElement!==cell)this.hideUsageTip();
      },{signal});
      host.addEventListener('pointerleave',()=>{if(document.activeElement!==this.usageAnchor)this.hideUsageTip();},{signal});
      host.addEventListener('focusout',()=>this.hideUsageTip(),{signal});
      grid.addEventListener('keydown',event=>{
        if(event.key==='Escape'&&this.usageTip){event.preventDefault();event.stopPropagation();this.hideUsageTip();return;}
        const delta={ArrowUp:-1,ArrowDown:1,ArrowLeft:-7,ArrowRight:7}[event.key];if(delta===undefined)return;
        const cells=[...grid.querySelectorAll('[data-heatmap-day]')],index=cells.indexOf(event.target);if(index<0)return;
        const next=cells[Math.max(0,Math.min(cells.length-1,index+delta))];event.preventDefault();
        for(const cell of cells)cell.tabIndex=cell===next?0:-1;next.focus({preventScroll:true});
      },{signal});
      window.addEventListener('scroll',()=>this.hideUsageTip(),{capture:true,signal});
      window.addEventListener('resize',()=>this.hideUsageTip(),{signal});
      document.addEventListener('pointerdown',event=>{if(this.usageAnchor&&host.contains(this.usageAnchor)&&!host.contains(event.target))this.hideUsageTip();},{signal});
    }
    showUsageTip(cell,value){
      this.hideUsageTip();this.usageAnchor=cell;
      const date=new Date((cell.dataset.trendDay||cell.dataset.heatmapDay)+'T12:00:00');
      const tip=document.createElement('div');tip.id='agy-kit-usage-tooltip';tip.setAttribute('role','tooltip');
      tip.className='surface-glass border rounded-lg bg-card text-foreground shadow-md';
      tip.style.cssText='position:fixed;z-index:10020;pointer-events:none;max-width:calc(100vw - 24px);min-width:230px;padding:10px 12px;line-height:1.45';
      tip.innerHTML=`<div style="font-size:0.75rem;font-weight:400">${date.getFullYear()}年${date.getMonth()+1}月${date.getDate()}日</div>
        <div style="font-size:0.8125rem;font-weight:500;margin:3px 0 8px">${compact(value.tokens||0)} Token · ${n(value.requests)} 次请求</div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 14px;border-top:1px solid var(--border);padding-top:7px;font-size:0.6875rem">
          ${[['输入',value.input],['输出',value.output],['缓存读取',value.cache],['缓存写入',value.cacheCreate]].map(([label,tokens])=>`<div><span style="color:var(--muted-foreground)">${label}</span><span style="float:right;margin-left:10px" title="${n(tokens)}">${compact(tokens||0)}</span></div>`).join('')}
        </div><div style="font-size:0.6875rem;color:var(--muted-foreground);margin-top:7px">合计 ${compact(value.tokens||0)} Token</div>`;
      document.body.appendChild(tip);this.usageTip=tip;cell.setAttribute('aria-describedby',tip.id);
      if(cell.dataset.trendDay){cell.querySelector('[data-trend-dot]').setAttribute('r','5.5');cell.querySelector('[data-trend-guide]').setAttribute('opacity','.45');}
      else{cell.style.outline='2px solid var(--primary,var(--cta,#007acc))';cell.style.outlineOffset='1px';}
      const rect=(cell.dataset.trendDay?cell.querySelector('[data-trend-dot]'):cell).getBoundingClientRect(),box=tip.getBoundingClientRect();
      tip.style.left=Math.max(12,Math.min(innerWidth-box.width-12,rect.left+rect.width/2-box.width/2))+'px';
      tip.style.top=Math.max(12,rect.top-box.height-10>=12?rect.top-box.height-10:Math.min(innerHeight-box.height-12,rect.bottom+10))+'px';
    }
    hideUsageTip(){
      this.usageTip?.remove();this.usageTip=null;
      if(this.usageAnchor){
        const cell=this.usageAnchor;cell.removeAttribute('aria-describedby');cell.style.outline='';cell.style.outlineOffset='';
        if(cell.dataset.trendDay){cell.querySelector('[data-trend-dot]').setAttribute('r','4');cell.querySelector('[data-trend-guide]').setAttribute('opacity','0');}
        this.usageAnchor=null;
      }
    }
    clearHeatmap(){this.hideUsageTip();this.heatmapEvents?.abort();this.heatmapEvents=null;}
    clearCharts(){this.clearHeatmap();this.trendEvents?.abort();this.trendEvents=null;}
    drawTrend(){
      this.hideUsageTip();this.trendEvents?.abort();
      const host=this.body.querySelector('[data-trend]'),daily=this.dailyMap(this.data?.daily);
      const now=new Date();now.setHours(12,0,0,0);
      let spanDays=7;
      if(typeof this.range==='number'&&this.range>=2)spanDays=this.range;
      else if(this.range==='all'){
        const firstDate=[...daily.keys()].sort()[0];
        const diff=firstDate?Math.round((now-new Date(firstDate+'T12:00:00'))/86400000)+1:30;
        spanDays=Math.max(7,Math.min(90,diff));
      }
      const points=[];
      for(let i=spanDays-1;i>=0;i--){const d=new Date(now);d.setDate(d.getDate()-i);const key=dateKey(d);points.push({date:key,...(daily.get(key)||{tokens:0,requests:0})});}
      const peak=Math.max(0,...points.map(p=>p.tokens)),max=Math.max(1,peak),width=620,height=160;
      const xy=points.map((p,i)=>[12+i/(points.length-1)*(width-24),height-16-p.tokens/max*(height-32)]);
      const stepW=points.length>1?(width-24)/(points.length-1):(width-24);
      host.innerHTML=`<svg viewBox="0 0 ${width} ${height}" style="width:100%;display:block;margin:auto 0;outline:none" role="group" aria-label="近 ${spanDays} 天每日 Token 趋势">
        <style>
          [data-trend-day],[data-trend-day]:focus,[data-trend-day]:focus-visible,[data-trend-day]:active{outline:none!important;outline-style:none!important;box-shadow:none!important;-webkit-tap-highlight-color:transparent!important;}
        </style>
        ${[0,1,2,3].map(i=>`<line x1="12" x2="608" y1="${16+i*42}" y2="${16+i*42}" stroke="currentColor" opacity=".12" stroke-dasharray="3 4"/>`).join('')}
        <path fill="none" stroke="var(--primary,var(--link,var(--cta,#5b95f5)))" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="${smoothTrendPath(xy)}"/>
        ${xy.map(([x,y],i)=>{
          const leftX=i===0?0:x-stepW/2,rightX=i===points.length-1?width:x+stepW/2;
          return `<g data-trend-day="${points[i].date}" role="button" tabindex="${i===xy.length-1?0:-1}" aria-label="${points[i].date}：${n(points[i].tokens)} Token · ${n(points[i].requests)} 次请求" style="cursor:pointer;outline:none;-webkit-tap-highlight-color:transparent">
          <line data-trend-guide x1="${x}" x2="${x}" y1="12" y2="148" stroke="var(--primary,var(--link,var(--cta,#5b95f5)))" stroke-dasharray="3 4" opacity="0" pointer-events="none"/>
          <circle data-trend-dot cx="${x}" cy="${y}" r="4" fill="var(--primary,var(--link,var(--cta,#5b95f5)))"/>
          <rect data-trend-hit x="${leftX.toFixed(2)}" y="0" width="${Math.max(1,rightX-leftX).toFixed(2)}" height="${height}" fill="transparent"/>
        </g>`;
        }).join('')}
      </svg><div style="display:flex;justify-content:space-between;font-size:0.6875rem;color:var(--muted-foreground)"><span>${points[0].date.slice(5)}</span><span>峰值 ${compact(peak)} Token</span><span>${points.at(-1).date.slice(5)}</span></div>`;
      this.bindTrend(host,new Map(points.map(p=>[p.date,p])));
    }
    bindTrend(host,daily){
      this.trendEvents=new AbortController();const signal=this.trendEvents.signal;
      const show=event=>{
        const point=event.target.closest('[data-trend-day]');if(!point||!host.contains(point))return;
        if(point!==this.usageAnchor)this.showUsageTip(point,daily.get(point.dataset.trendDay));
      };
      host.addEventListener('pointerover',show,{signal});host.addEventListener('focusin',show,{signal});
      host.addEventListener('pointerdown',event=>{
        const point=event.target.closest('[data-trend-day]');
        if(point&&host.contains(point)){event.preventDefault();show(event);}
      },{signal});
      host.addEventListener('pointerout',event=>{
        const point=event.target.closest('[data-trend-day]');
        if(point===this.usageAnchor&&!point.contains(event.relatedTarget)&&document.activeElement!==point)this.hideUsageTip();
      },{signal});
      host.addEventListener('pointerleave',()=>{if(document.activeElement!==this.usageAnchor)this.hideUsageTip();},{signal});
      host.addEventListener('focusout',()=>this.hideUsageTip(),{signal});
      host.addEventListener('keydown',event=>{
        if(event.key==='Escape'&&this.usageTip){event.preventDefault();event.stopPropagation();this.hideUsageTip();return;}
        const delta={ArrowLeft:-1,ArrowRight:1,Home:-Infinity,End:Infinity}[event.key];if(delta===undefined)return;
        const points=[...host.querySelectorAll('[data-trend-day]')],index=points.indexOf(event.target);if(index<0)return;
        const next=points[Math.max(0,Math.min(points.length-1,index+delta))];event.preventDefault();
        for(const point of points)point.tabIndex=point===next?0:-1;next.focus({preventScroll:true});
      },{signal});
      window.addEventListener('scroll',()=>this.hideUsageTip(),{capture:true,signal});
      window.addEventListener('resize',()=>this.hideUsageTip(),{signal});
      document.addEventListener('pointerdown',event=>{if(this.usageAnchor&&host.contains(this.usageAnchor)&&!host.contains(event.target))this.hideUsageTip();},{signal});
    }
    destroy(){this.clearCharts();this.estimatePanel?.destroy();this.request?.abort();this.alive=false;this.root?.remove();}
  }
  ns.__AGY_KIT_REPORTS_PANEL__=ReportsPanel;
})();
