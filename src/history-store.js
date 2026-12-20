'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');
const { calculateRecordCost, loadPricingOverrides } = require('./pricing-catalog');
const numeric = value => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
const dateKey = value => { const d = new Date(value); return Number.isNaN(d.getTime()) ? null : `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
function normalize(event, { session, source, line }) {
  const usage = event.chatModel?.usage || event.metadata?.modelUsage || event;
  const input = numeric(usage.inputTokens ?? usage.input_tokens), output = numeric(usage.outputTokens ?? usage.output_tokens);
  const cache = numeric(usage.cacheReadTokens ?? usage.cache_read_tokens), cacheCreate = numeric(usage.cacheCreationTokens ?? usage.cache_creation_tokens);
  const date = dateKey(event.created_at || event.createdAt || event.metadata?.createdAt);
  if (!date || !(input + output + cache + cacheCreate)) return null;
  const step = event.step_index ?? event.stepIndex ?? line;
  return { id: `${session}:${step}`, source, session, step, date, at:Math.floor(Date.parse(event.created_at || event.createdAt || event.metadata?.createdAt)/1000), model: String(event.chatModel?.modelDisplayName || event.model || event.modelId || usage.model || ''), input, output, cache, cacheCreate };
}
// transcript 和轨迹步骤编号不同；只在同一会话中按时间或实际用量逐条配对。
function mergeArchive(rows, archived) {
  const byTime=new Map(),byUsage=new Map(),used=new Set();
  const signature=r=>[r.session,r.date,r.input,r.output,r.cache,r.cacheCreate].join(':');
  const append=(index,key,id)=>{const list=index.get(key)||[];list.push(id);index.set(key,list);};
  for(const [id,r] of rows){append(byUsage,signature(r),id);if(Number.isInteger(r.at))append(byTime,`${r.session}:${r.at}`,id);}
  for(const r of archived){
    if(r.source==='cli')continue;
    const exact=(byUsage.get(signature(r))||[]).find(id=>!used.has(id));
    const timed=Number.isInteger(r.at)?(byTime.get(`${r.session}:${r.at}`)||[]).filter(id=>!used.has(id)):[];
    const id=exact??(timed.length===1?timed[0]:undefined);
    if(id!==undefined){const previous=rows.get(id);used.add(id);if(r.output>=previous.output)rows.set(id,{...previous,...r,id:previous.id,step:previous.step});else if(!previous.model&&r.model)rows.set(id,{...previous,model:r.model});}
    else rows.set(`archive:${r.id}`,r);
  }
}
function parseAnnotationTitle(text) {
  const m = String(text || '').match(/\btitle:"((?:[^"\\]|\\.)*)"/);
  if (!m) return '';
  const bytes = [];
  const raw = m[1];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (/[0-7]{3}/.test(raw.slice(i + 1, i + 4))) {
        bytes.push(parseInt(raw.slice(i + 1, i + 4), 8));
        i += 3;
      } else {
        const mapped = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' }[next] ?? next;
        bytes.push(...Buffer.from(mapped, 'utf8'));
        i += 1;
      }
    } else {
      bytes.push(...Buffer.from(raw[i], 'utf8'));
    }
  }
  return Buffer.from(bytes).toString('utf8').trim().slice(0, 120);
}
function parseWorkspaceProject(workspaceUris) {
  if (!workspaceUris || workspaceUris === '[]') return '';
  try {
    const arr = JSON.parse(workspaceUris);
    if (!Array.isArray(arr) || !arr[0]) return '';
    return decodeURIComponent(String(arr[0]).split('/').filter(Boolean).pop() || '').trim().slice(0, 80);
  } catch {
    return '';
  }
}
class HistoryStore {
  constructor({ home = os.homedir(), stateDir = path.join(home,'.gemini/agy-kit') } = {}) {
    this.home = home; this.stateDir = stateDir; this.file = path.join(stateDir, 'usage-records.json');
    this.cache = new Map(); this.titleCache = new Map(); this.collectPending = null;
    this._archiveMap = null; this._archiveFileKey = '';
    this._summaryDbCache = null; this._summaryDbKey = '';
  }
  async _loadArchiveMap({ throwOnCorrupt = true } = {}) {
    const stat = await fs.promises.stat(this.file).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    if (!stat) {
      this._archiveMap = new Map();
      this._archiveFileKey = 'ENOENT';
      return { map: this._archiveMap, warnings: [] };
    }
    const key = `${stat.size}:${stat.mtimeMs}`;
    if (this._archiveMap && this._archiveFileKey === key) return { map: this._archiveMap, warnings: [] };
    let parsed;
    try {
      parsed = JSON.parse(await fs.promises.readFile(this.file, 'utf8'));
      if (!Array.isArray(parsed)) throw new Error('not array');
    } catch {
      if (throwOnCorrupt) throw new Error('用量归档损坏，未覆盖');
      return { map: new Map(), warnings: ['用量归档无法读取'] };
    }
    const map = new Map(parsed.map(r => [r.id, r]));
    this._archiveMap = map;
    this._archiveFileKey = key;
    return { map, warnings: [] };
  }
  async loadSummaryDbMeta() {
    const dbPath = path.join(this.home, '.gemini', 'antigravity', 'conversation_summaries.db');
    const stat = await fs.promises.stat(dbPath).catch(() => null);
    if (!stat) return new Map();
    const walStat = await fs.promises.stat(`${dbPath}-wal`).catch(() => null);
    const key = `${stat.size}:${stat.mtimeMs}|${walStat ? `${walStat.size}:${walStat.mtimeMs}` : ''}`;
    if (this._summaryDbCache && this._summaryDbKey === key) return this._summaryDbCache;
    let DatabaseSync;
    try { ({ DatabaseSync } = require('node:sqlite')); } catch { return new Map(); }
    const map = new Map();
    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db.prepare('SELECT conversation_id, title, project_id, workspace_uris FROM conversation_summaries').all();
      for (const row of rows) {
        const sid = row?.conversation_id;
        if (!sid || !/^[a-f\d-]{36}$/i.test(sid)) continue;
        const title = String(row.title || '').trim().slice(0, 120);
        const project = row.project_id === 'outside-of-project' ? '' : parseWorkspaceProject(row.workspace_uris);
        if (title || project) map.set(sid, { title, project });
      }
      this._summaryDbCache = map;
      this._summaryDbKey = key;
    } catch {
      return this._summaryDbCache || new Map();
    } finally {
      try { db?.close(); } catch {}
    }
    return map;
  }
  async record(records) {
    // 只保存计数和模型标识，不落盘对话正文。复用内存索引避免每次整包读取重解析。
    const { map: rows } = await this._loadArchiveMap({ throwOnCorrupt: true });
    let dirty = false;
    for (const r of records) {
      if (r.source === 'cli') continue;
      if (!/^[a-f\d-]{36}$/i.test(r.session) || !Number.isInteger(r.step) || r.step < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) continue;
      const clean = { id: `${r.session}:${r.step}`, session:r.session, step:r.step, source:'desktop', date:r.date, at:Number.isInteger(r.at)?r.at:undefined, model:String(r.model||'').slice(0,120), input:numeric(r.input), output:numeric(r.output), cache:numeric(r.cache), cacheCreate:numeric(r.cacheCreate) };
      const prev = rows.get(clean.id);
      const project = String(r.project || prev?.project || '').trim().slice(0,80);
      const title = String(r.title || prev?.title || '').trim().slice(0,120);
      if (project) clean.project = project;
      if (title) clean.title = title;
      const shouldUpdate = !prev || clean.output >= prev.output || (!prev.project && clean.project) || (!prev.title && clean.title);
      if (shouldUpdate) {
        const unchanged = prev && prev.output === clean.output && prev.input === clean.input && prev.cache === clean.cache && prev.cacheCreate === clean.cacheCreate && prev.model === clean.model && prev.date === clean.date && prev.at === clean.at && (prev.project || '') === (clean.project || '') && (prev.title || '') === (clean.title || '');
        rows.set(clean.id, clean);
        if (!unchanged) dirty = true;
      }
    }
    if (rows.size > 100000) throw new Error('用量归档达到 10 万条，请导出后再整理');
    if (!dirty) return;
    await fs.promises.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});
    const temp = this.file+'.tmp';
    await fs.promises.writeFile(temp,JSON.stringify([...rows.values()]),{mode:0o600});
    await fs.promises.rename(temp,this.file);
    const stat = await fs.promises.stat(this.file).catch(() => null);
    if (stat) this._archiveFileKey = `${stat.size}:${stat.mtimeMs}`;
  }
  async scan(extraMeta) {
    return this.read(extraMeta);
  }
  async collectRecords() {
    if (this.collectPending) return this.collectPending;
    this.collectPending = this._collectRecords().finally(() => { this.collectPending = null; });
    return this.collectPending;
  }
  async readAnnotationTitle(sessionId) {
    if (!/^[a-f\d-]{36}$/i.test(sessionId)) return '';
    const file = path.join(this.home, '.gemini', 'antigravity', 'annotations', `${sessionId}.pbtxt`);
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat || stat.size > 64 * 1024) return '';
    const cached = this.titleCache.get(sessionId);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.title;
    const text = await fs.promises.readFile(file, 'utf8').catch(() => '');
    const title = parseAnnotationTitle(text);
    this.titleCache.set(sessionId, { mtimeMs: stat.mtimeMs, title });
    if (this.titleCache.size > 1024) this.titleCache.delete(this.titleCache.keys().next().value);
    return title;
  }
  async _collectRecords() {
    const rows = new Map(), warnings = [], files=[];
    const walk = async (dir, source, base, depth=0) => {
      if (depth>8) {warnings.push('部分目录超过扫描深度'); return;}
      let entries; try { entries=await fs.promises.readdir(dir,{withFileTypes:true}); } catch(e) {if(e.code!=='ENOENT')warnings.push('部分历史目录无法读取');return;}
      for(const e of entries) {
        if(files.length>=3000){warnings.push('达到 3000 个日志扫描上限');return;}
        const full=path.join(dir,e.name);
        if(e.isDirectory()&&!['steps','scratch','chunks'].includes(e.name))await walk(full,source,base,depth+1);
        else if(e.isFile()&&e.name==='transcript.jsonl')files.push({path:full,source,session:path.relative(base,full).split(path.sep)[0]});
      }
    };
    const base=path.join(this.home,'.gemini','antigravity','brain');await walk(base,'desktop',base);
    for(const file of files) {
      const stat=await fs.promises.stat(file.path).catch(()=>null); if(!stat){warnings.push('部分日志已移动');continue;}
      const key=`${stat.size}:${stat.mtimeMs}`; let cached=this.cache.get(file.path);
      if(!cached||cached.key!==key) {
        const records=[];let line=0,bad=0;
        if(stat.size>64*1024*1024){warnings.push('跳过超过 64 MiB 的日志');continue;}
        const stream=fs.createReadStream(file.path); const reader=readline.createInterface({input:stream,crlfDelay:Infinity});
        try{for await(const text of reader){line++;if(text.length>4*1024*1024){bad++;continue;}try{const r=normalize(JSON.parse(text),{...file,line});if(r)records.push(r);}catch{if(text.trim())bad++;}}}catch{bad++;}finally{reader.close();stream.destroy();}
        cached={key,records,bad};this.cache.set(file.path,cached);if(this.cache.size>512)this.cache.delete(this.cache.keys().next().value);
      }
      if(cached.bad)warnings.push(`${cached.bad} 条日志未能解析`);
      for(const r of cached.records){const prev=rows.get(r.id);if(!prev||r.output>=prev.output)rows.set(r.id,r);}
    }
    const { map: archiveMap, warnings: archWarnings } = await this._loadArchiveMap({ throwOnCorrupt: false });
    if (archWarnings.length) warnings.push(...archWarnings);
    if (archiveMap.size) mergeArchive(rows, archiveMap.values());
    return { records: [...rows.values()], warnings, filesCount: files.length };
  }
  async read(extraMeta) {
    const collected = await this.collectRecords();
    const warnings = collected.warnings;
    const daily = new Map(), totals={input:0,output:0,cache:0,cacheCreate:0,requests:0};
    const result = collected.records;
    const sessionMeta = new Map();
    const safeExtra = extraMeta && typeof extraMeta === 'object' && !Array.isArray(extraMeta) ? extraMeta : null;
    for (const r of result) {
      if (!r.session) continue;
      const cur = sessionMeta.get(r.session) || { project: '', title: '' };
      if (!cur.project && r.project) cur.project = r.project;
      if (!cur.title && r.title) cur.title = r.title;
      sessionMeta.set(r.session, cur);
    }
    const dbMeta = await this.loadSummaryDbMeta();
    const missingTitles = [];
    for (const [sid, cur] of sessionMeta) {
      const ext = safeExtra?.[sid];
      if (ext && typeof ext === 'object') {
        if (!cur.project && typeof ext.project === 'string') cur.project = ext.project.trim().slice(0, 80);
        if (!cur.title && typeof ext.title === 'string') cur.title = ext.title.trim().slice(0, 120);
      }
      const fromDb = dbMeta.get(sid);
      if (fromDb) {
        if (!cur.project && fromDb.project) cur.project = fromDb.project;
        if (!cur.title && fromDb.title) cur.title = fromDb.title;
      }
      if (!cur.title) missingTitles.push([sid, cur]);
    }
    if (missingTitles.length) {
      await Promise.all(missingTitles.map(async ([sid, cur]) => {
        const t = await this.readAnnotationTitle(sid);
        if (t) cur.title = t;
      }));
    }
    const models = new Map(), projects = new Map(), sessions = new Map(), byDate = new Map();
    const overrides = loadPricingOverrides(this.home, this.stateDir);
    for(const r of result) {
      const tok = r.input+r.output+r.cache+r.cacheCreate;
      const cost = calculateRecordCost(r, overrides);
      const model = r.model || '模型未记录'; const group = models.get(model) || {name:model,tokens:0,requests:0,usd:0,savedUsd:0,priced:false};group.tokens+=tok;group.requests++;group.usd+=cost.usd;group.savedUsd+=cost.savedUsd;group.priced=group.priced||cost.priced;models.set(model,group);
      const meta = sessionMeta.get(r.session) || {};
      const projName = r.project || meta.project || '未归类项目';
      const proj = projects.get(projName) || { name: projName, tokens: 0, requests: 0, sessionIds: new Set() };
      proj.tokens += tok; proj.requests++; if (r.session) proj.sessionIds.add(r.session);
      projects.set(projName, proj);
      const sTitle = r.session ? (r.title || meta.title || `会话 ${String(r.session).slice(0, 8)}`) : '';
      if (r.session) {
        const sess = sessions.get(r.session) || { id: r.session, title: sTitle, project: projName, tokens: 0, requests: 0 };
        sess.tokens += tok; sess.requests++;
        sessions.set(r.session, sess);
      }
      let bucket = byDate.get(r.date);
      if (!bucket) { bucket = { models: new Map(), modelCosts: new Map(), projects: new Map(), sessions: new Map() }; byDate.set(r.date, bucket); }
      bucket.models.set(model, (bucket.models.get(model) || 0) + tok);
      const mc = bucket.modelCosts.get(model) || { usd: 0, savedUsd: 0, priced: false, requests: 0 };
      mc.usd += cost.usd; mc.savedUsd += cost.savedUsd; mc.priced = mc.priced || cost.priced; mc.requests += 1;
      bucket.modelCosts.set(model, mc);
      const dp = bucket.projects.get(projName) || { tokens: 0, requests: 0, sessionIds: new Set() };
      dp.tokens += tok; dp.requests++; if (r.session) dp.sessionIds.add(r.session);
      bucket.projects.set(projName, dp);
      if (r.session) {
        const ds = bucket.sessions.get(r.session) || { id: r.session, title: sTitle, project: projName, tokens: 0, requests: 0 };
        ds.tokens += tok; ds.requests++;
        bucket.sessions.set(r.session, ds);
      }
      const key=`${r.date}:${r.source}`;const day=daily.get(key)||{date:r.date,source:r.source,input:0,output:0,cache:0,cacheCreate:0,requests:0};
      for(const target of [day,totals]){for(const k of ['input','output','cache','cacheCreate'])target[k]+=numeric(r[k]);target.requests++;}daily.set(key,day);
    }
    const topProjects = [...projects.values()].map(p => ({ name: p.name, tokens: p.tokens, requests: p.requests, sessions: p.sessionIds.size })).sort((a, b) => b.tokens - a.tokens).slice(0, 8);
    const topSessions = [...sessions.values()].sort((a, b) => b.tokens - a.tokens).slice(0, 8);
    const dailyDetails = {};
    for (const [date, b] of byDate) {
      dailyDetails[date] = {
        models: Object.fromEntries(b.models),
        modelCosts: Object.fromEntries(b.modelCosts),
        projects: Object.fromEntries([...b.projects.entries()].map(([k, v]) => [k, { tokens: v.tokens, requests: v.requests, sessions: [...v.sessionIds] }])),
        sessions: Object.fromEntries(b.sessions)
      };
    }
    return {models:[...models.values()].sort((a,b)=>b.tokens-a.tokens),projects:topProjects,sessions:topSessions,dailyDetails,daily:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date)),totals,records:result.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,500),warnings:[...new Set(warnings)],files:collected.filesCount,scope:'仅统计本机客户端可读取的用量记录',scannedAt:Date.now()};
  }
}
module.exports={HistoryStore,normalize,dateKey,mergeArchive};
