import express from 'express';
import {randomInt} from 'node:crypto';
import {isIP} from 'node:net';

export function registerBooks(app:express.Express){
 const max=48*1024*1024;
 const pool=new Map<string,{data:Buffer,expires:number}>();
 const rates=new Map<string,{until:number,count:number}>();
 let uploading=false;
 function purge(){
  for(const [key,item] of pool)if(item.expires<=Date.now())pool.delete(key);
  for(const [key,r] of rates)if(r.until<=Date.now())rates.delete(key);
 }
 setInterval(purge,1000).unref();
 app.use('/api/book-transfer',(req,res,next)=>{
  purge();
  res.set('Cache-Control','no-store');
  if(req.method!=='POST'||req.get('X-Book')!=='1'||(req.get('Origin')&&req.get('Origin')!=='https://'+req.get('host')&&!req.hostname.match(/^(localhost|127\.0\.0\.1)$/))){
   res.sendStatus(403);return;
  }
  const ip=req.get('cf-connecting-ip')||'';
  const key=(isIP(ip)?ip:req.socket.remoteAddress||'')+req.path.slice(0,10);
  const rate=rates.get(key)||{until:Date.now()+60000,count:0};
  if(++rate.count>20||rates.size>5000){res.sendStatus(429);return}
  rates.set(key,rate);next();
 });
 app.post('/api/book-transfer/send',(req,res,next)=>{
  const len=Number(req.get('content-length'));
  if(!len||len>max||!req.is('application/octet-stream')){res.sendStatus(413);return}
  if(uploading||pool.size>=20||[...pool.values()].reduce((s,v)=>s+v.data.length,len)>2*max){res.sendStatus(503);return}
  uploading=true;res.once('close',()=>{uploading=false});req.setTimeout(90000,()=>req.destroy());next();
 },express.raw({limit:max,inflate:false}), (req,res)=>{
  const data:Buffer=req.body;
  if(!Buffer.isBuffer(data)||data.length<22||data.readUInt32LE(0)!==0x04034b50){res.sendStatus(400);return}
  let code='';
  do{code=Array.from({length:6},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]).join('')}
  while(pool.has(code)||!/[A-Z]/.test(code)||!/[0-9]/.test(code));
  const expires=Date.now()+300000;
  pool.set(code,{data,expires});res.json({code,expires});
 });
 app.post('/api/book-transfer/receive',(req,res)=>{
  const code=req.get('X-Book-Code')||'',entry=pool.get(code);
  if(!entry||entry.expires<=Date.now()){res.sendStatus(404);return}
  pool.delete(code);
  res.set('Content-Disposition','attachment; filename="CBL.zip"').type('application/zip').send(entry.data);
 });
}
