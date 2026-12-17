'use strict';
const fs=require('fs');const path=require('path');const os=require('os');
const FILE=path.join(os.homedir(),'.gemini/agy-kit/settings.json');
const KEYS=new Set(['capsule','contextDetailed','quotaPool','history','inlineUndo','folderStatus','terminalFont']);
function validate(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('设置格式无效');
  for(const key of Object.keys(value)){
    if(key!=='modules'&&key!=='terminalFontFamily'&&key!=='terminalFontSize')throw new Error('设置包含未知配置项');
  }
  if(!value.modules||typeof value.modules!=='object'||Array.isArray(value.modules)||value.modules===null)throw new Error('设置格式无效');
  const modules={};for(const [key,enabled] of Object.entries(value.modules)){
    if(!KEYS.has(key)||typeof enabled!=='boolean')throw new Error('设置包含未知开关或非布尔值');modules[key]=enabled;
  }
  const result={modules};
  if(value.terminalFontFamily!==undefined){
    if(typeof value.terminalFontFamily!=='string'||!value.terminalFontFamily.trim()||value.terminalFontFamily.length>240)throw new Error('终端字体配置无效');
    result.terminalFontFamily=value.terminalFontFamily.trim();
  }
  if(value.terminalFontSize!==undefined){
    const size=Number(value.terminalFontSize);
    if(!Number.isInteger(size)||size<10||size>24)throw new Error('终端字号配置无效');
    result.terminalFontSize=size;
  }
  return result;
}
function read(file=FILE){try{const parsed=JSON.parse(fs.readFileSync(file,'utf8'));if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)){delete parsed.quotaDisplay;if(parsed.modules&&typeof parsed.modules==='object'&&!Array.isArray(parsed.modules))delete parsed.modules.recentSection;}return validate(parsed);}catch{return null;}}
function write(value,file=FILE){
  const clean=validate(value);fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temporary=file+'.tmp';try{fs.writeFileSync(temporary,JSON.stringify(clean),{mode:0o600});fs.chmodSync(temporary,0o600);fs.renameSync(temporary,file);}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
  return clean;
}
module.exports={read,write};
