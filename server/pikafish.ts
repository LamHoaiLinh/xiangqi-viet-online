import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {createInterface} from 'node:readline';
import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import type {Express} from 'express';

type Row={pv:number[],v:number,d:number};
type Result={ok:boolean,terminal:boolean,reason:string,engine:string,rows:Row[]};
let busy=false, successes=0, failures=0, tests=0, ready=false, reason='Đang kiểm tra lúc khởi động', engine='Pikafish', testedAt='';
let checking:Promise<void>|undefined,lastCheck=0;
const cwd=path.resolve(process.env.PIKAFISH_DIR||'pika');
let version='Pikafish';
function readVersion(){try{version=JSON.parse(readFileSync(path.join(cwd,'version.json'),'utf8')).tag||version}catch{}}
readVersion();
let installing=false;
const runtime=(process.report?.getReport() as {header?:{glibcVersionRuntime?:string}})?.header?.glibcVersionRuntime||'unknown';
function ensureInstalled(){
 if(existsSync(path.join(cwd,'engine'))&&existsSync(path.join(cwd,'pikafish.nnue')))return Promise.resolve(true);
 installing=true;reason='Đang tải và cài Pikafish Linux';return new Promise<boolean>(resolve=>{
  let logs='',done=false;
  const child=spawn(process.execPath,[path.resolve('tools/install-pika.mjs')],{cwd:process.cwd(),env:{...process.env,PIKAFISH_DIR:cwd},stdio:['ignore','pipe','pipe']});
  const timer=setTimeout(()=>{child.kill('SIGKILL');finish(false)},240000);
  function finish(ok:boolean){if(done)return;done=true;clearTimeout(timer);installing=false;
   if(!ok)reason='Chưa cài được Pikafish: '+(logs.trim().split('\n').at(-1)||'Thử lại sau');
   else readVersion();resolve(ok)}
  for(const stream of [child.stdout,child.stderr])stream.on('data',v=>{logs=(logs+String(v)).slice(-700);console.log('[Pikafish install]',String(v).trim())});
  child.on('error',e=>{logs=e.message;finish(false)});
  child.on('exit',()=>finish(existsSync(path.join(cwd,'engine'))&&existsSync(path.join(cwd,'pikafish.nnue'))));
 });
}
const startFen='rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';
const fen=(b:number[],side:number)=>{
 const rows:string[]=[];
 for(let i=0;i<90;i+=9){
  let r='',gap=0;
  for(const p of b.slice(i,i+9)){
   if(!p){gap++;continue}
   const c=' rnbakcp'[p&15];r+=(gap||'')+(p<32?c.toUpperCase():c);gap=0;
  }
  rows.push(r+(gap||''));
 }
 return rows.join('/')+(side===1?' w':' b')+' - - 0 1';
};
let warm:ChildProcessWithoutNullStreams|undefined;
function run(f:string,side:number,command:string,multi:number,onRows:(r:Row[])=>void,limit:number){
 let cancel=()=>{};
 const promise=new Promise<Result>(resolve=>{
  let child:ChildProcessWithoutNullStreams;
  const reused=!!warm&&warm.exitCode===null&&!warm.signalCode&&!warm.killed;
  try{child=reused?warm!:spawn(path.join(cwd,'engine'),[],{cwd,stdio:'pipe'})}catch(e){resolve({ok:false,terminal:false,reason:String(e),engine,rows:[]});return}
  let finished=false,who=engine,stderr='',list:Row[]=[],stage=0;
  let killTimer:ReturnType<typeof setTimeout>|undefined;
  let timer=setTimeout(()=>finish(false,'Quá thời gian khởi động Pikafish'),60000);
  function searchTimeout(){
   if(stage===3){send('stop');killTimer=setTimeout(()=>finish(false,'Quá thời gian dừng động cơ'),2500)}
   else finish(false,'Quá thời gian bắt tay UCI')
  }
  function send(s:string){if(!finished)child.stdin.write(s+'\n')}
  function finish(ok:boolean,message:string,terminal=false){
   if(finished)return;
   finished=true;clearTimeout(timer);clearTimeout(killTimer);
   lines.close();child.off('close',exit);child.stderr.off('data',log);
   child.off('error',fail);child.stdin.off('error',fail);
   if(ok)warm=child;
   else{warm=undefined;child.kill('SIGKILL')}
   resolve({ok,terminal,reason:message,engine:who,rows:list.filter(Boolean)});
  }
  cancel=()=>finish(false,'Đã hủy');
  const fail=(e:Error)=>finish(false,e.message);
  const exit=(code:number|null)=>finish(false,'Engine thoát '+code+' '+stderr.slice(-180));
  const log=(v:Buffer)=>{stderr=(stderr+String(v)).slice(-400)};
  if(!reused){child.on('error',()=>{});child.stdin.on('error',()=>{})}
  child.on('error',fail);child.on('close',exit);child.stdin.on('error',fail);child.stderr.on('data',log);
  const lines=createInterface({input:child.stdout});
  lines.on('line',raw=>{
   if(finished)return;
   const l=raw.trim();
   if(l.startsWith('id name '))who=l.slice(8);
   if(l==='uciok'&&stage===1){stage=2;if(reused)send('ucinewgame\nsetoption name MultiPV value '+multi+'\nisready');else send('setoption name Threads value 1\nsetoption name Hash value 16\nsetoption name EvalFile value '+path.join(cwd,'pikafish.nnue')+'\nsetoption name MultiPV value '+multi+'\nisready')}
   if(l==='readyok'&&stage===2){stage=3;clearTimeout(timer);timer=setTimeout(searchTimeout,limit);send('position fen '+f+'\n'+command)}
   if(l.startsWith('bestmove ')){
    const mv=l.split(/\s+/)[1],terminal=/^(0000|none|\(none\))$/.test(mv);
    finish(stage===3&&(terminal||(/^[a-i][0-9][a-i][0-9]$/.test(mv)&&list.some(Boolean))),terminal?'Hết nước':'',terminal);return;
   }
   const m=l.match(/\bdepth (\d+)\b.*?\bscore (cp|mate) (-?\d+).*?\bpv (.+)/);
   if(!m||/\b(?:upperbound|lowerbound)\b/.test(l))return;
   const idx=Number(l.match(/\bmultipv (\d+)/)?.[1]||1)-1;
   if(idx<0||idx>=multi)return;
   const sq=(s:string)=>s.charCodeAt(0)-97+9*(9-Number(s[1]));
   const pv=m[4].trim().split(/\s+/).slice(0,15).filter(x=>/^[a-i][0-9][a-i][0-9]$/.test(x)).map(x=>sq(x)*90+sq(x.slice(2)));
   if(!pv.length)return;
   let v=Number(m[3]);if(m[2]==='mate')v=(v>=0?1:-1)*(30000-Math.abs(v));
   list[idx]={pv,v:side===1?v:-v,d:Number(m[1])};
   onRows(list.filter(Boolean));
  });
  stage=1;send('uci');
 });
 return {promise,cancel:()=>cancel()};
}
async function selfTest(){
 if(busy||checking)return checking;
 busy=true;lastCheck=Date.now();tests=0;ready=false;reason='Đang thử 3 thế cờ';
 checking=(async()=>{
  if(!await ensureInstalled())return;
  reason='Đang thử 3 thế cờ';
  const positions=[{f:startFen,s:1},{f:startFen.replace(' w ',' b '),s:2},{f:'rnbakabnr/9/1c5c1/p1p1p1p1p/9/2P6/P3P1P1P/1C5C1/9/RNBAKABNR b - - 0 1',s:2}];
  for(const pos of positions){
   const r=await run(pos.f,pos.s,'go depth 3',1,()=>{},10000).promise;
   if(!r.ok||!r.rows.length||!r.rows[0].pv.length){reason=r.reason||'Không có PV hợp lệ';return}
   engine=r.engine;tests++;
  }
  ready=true;reason='3/3 thế có kết quả';testedAt=new Date().toISOString();
 })().catch(e=>{reason=String(e)}).finally(()=>{busy=false;checking=undefined});
 return checking;
}
export function registerPikafish(app:Express){
 app.get('/api/pikafish/health',async(_req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(!ready&&!busy&&Date.now()-lastCheck>15000)void selfTest();
  if(checking&&!installing)await checking;
  // Report the startup test and subsequent request counters.
  res.json({ready,engine,version,tests,successes,failures,busy,installing,glibc:runtime,reason,testedAt});
 });
 app.post('/api/pikafish',async(req,res)=>{
  const {board:b,side,depth,quick}=req.body||{};
  if(!Array.isArray(b)||b.length!==90||![1,2].includes(side)||!Number.isInteger(depth)||depth<1||depth>128||b.some(p=>!Number.isInteger(p)||p!==0&&!(p>=17&&p<=23||p>=33&&p<=39))||[21,37].some(k=>b.filter(p=>p===k).length!==1)){res.sendStatus(400);return}
  if(!ready&&!busy&&Date.now()-lastCheck>15000)void selfTest();
  if(installing){res.sendStatus(503);return}
  if(checking)await checking;
  if(busy){res.sendStatus(429);return}
  if(!ready){res.sendStatus(503);return}
  busy=true;
  res.setHeader('Content-Type','application/x-ndjson');res.setHeader('Cache-Control','no-store');res.setHeader('X-LHL-Version',version);
  const ms=Math.min(5000,Math.max(100,Number(req.body.ms)||350));
  const runNow=run(fen(b,side),side,quick?'go movetime '+ms+' depth '+depth:'go depth '+depth,quick?1:10,
    rows=>{if(!res.destroyed&&!res.writableEnded)res.write(JSON.stringify(rows)+'\n')},quick?10000:120000);
  let cancelled=false;
  res.on('close',()=>{if(!res.writableEnded){cancelled=true;runNow.cancel()}});
  try{
   const r=await runNow.promise;
   if(cancelled)return;
   if(r.ok){successes++;engine=r.engine;if(r.terminal&&!r.rows.length)res.write('[]\n');res.write(JSON.stringify({complete:true,terminal:r.terminal})+'\n')}
   else{failures++;reason=r.reason;if(!res.headersSent)res.status(503)}
   res.end();
  }finally{busy=false}
 });
 // Startup checks exercise UCI, NNUE loading, a real search, both colors, and another position.
 void selfTest();
}
