import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { registerSocketHandlers } from './socketHandlers.js';
import { publicSummaries } from './roomManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, credentials: true } });

app.use(express.json());
app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'Cờ Tướng Việt - Trí Tuệ Việt' }));
app.get('/api/rooms', (_req, res) => res.json(publicSummaries()));

const clientDist = path.resolve(__dirname, '../../client/dist');
app.use(express.static(clientDist));
app.get('*', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));

registerSocketHandlers(io);
const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`Xiangqi server listening on ${port}`));

import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
let occupied=false
app.post('/api/pikafish',(req,res)=>{
 const {board:b,side,depth,quick}=req.body||{}
 if(occupied){res.sendStatus(429);return}
 if(!Array.isArray(b)||b.length!==90||![1,2].includes(side)||!Number.isInteger(depth)||depth<1||depth>128||b.some(p=>!Number.isInteger(p)||p!==0&&!(p>=17&&p<=23||p>=33&&p<=39))||[21,37].some(k=>b.filter(p=>p===k).length!==1)){res.sendStatus(400);return}
 const rows=[]
 for(let i=0;i<90;i+=9){
 let r='',gap=0
 for(const p of b.slice(i,i+9)){if(!p){gap++;continue}
 const c=' rnbakcp'[p&15];r+=(gap||'')+(p<32?c.toUpperCase():c);gap=0}
 rows.push(r+(gap||''))
 }
 occupied=true
 const child=spawn('./engine',[],{cwd:path.resolve('pika'),stdio:'pipe'})
 res.setHeader('Content-Type','application/x-ndjson')
 res.setHeader('Cache-Control','no-store')
 let finished=false
 function finish(){
 if(finished)return
 finished=true;clearTimeout(timer);child.kill('SIGKILL');occupied=false
 if(!res.headersSent)res.status(503)
 res.end()
 }
 const timer=setTimeout(finish,quick?12000:120000)
 res.on('close',finish);child.on('error',finish);child.on('close',finish)
 child.stdin.on('error',finish);child.stderr.resume()
 const send=(s:string)=>child.stdin.write(s+'\n')
 const list:any[]=[]
 createInterface({input:child.stdout}).on('line',l=>{
 if(finished)return
 if(l==='uciok')send('setoption name Threads value 1\nsetoption name Hash value 32\nsetoption name EvalFile value pikafish.nnue\nsetoption name MultiPV value '+(quick?1:10)+'\nisready')
 if(l==='readyok')send('position fen '+rows.join('/')+(side===1?' w':' b')+' - - 0 1\n'+(quick?'go movetime '+Math.min(5000,Math.max(100,Number(req.body.ms)||350)):'go depth '+depth))
 if(l.startsWith('bestmove')){if(!list.length&&/0000|none/.test(l))res.write('[]\n');finish();return}
 const m=l.match(/ depth (\d+) .*?score (cp|mate) (-?\d+).*? pv (.+)/)
 if(!m||/bound/.test(l))return
 const idx=Number(l.match(/ multipv (\d+)/)?.[1]||1)-1
 const sq=(s:string)=>s.charCodeAt(0)-97+9*(9-Number(s[1]))
 const pv=m[4].trim().split(/\s+/).slice(0,15).filter(x=>/^[a-i]\d[a-i]\d$/.test(x)).map(x=>sq(x)*90+sq(x.slice(2)))
 if(!pv.length)return
 let v=Number(m[3]);if(m[2]==='mate')v=(v>0?1:-1)*(50000-Math.abs(v))
 list[idx]={pv,v:side===1?v:-v,d:Number(m[1])}
 res.write(JSON.stringify(list.filter(Boolean))+'\n')
 })
 send('uci')
})
