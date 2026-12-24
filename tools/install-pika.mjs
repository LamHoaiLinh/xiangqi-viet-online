// Install the official Linux engine and NNUE, then verify a real UCI search before publishing it.
import {createRequire} from 'node:module'
import {spawn,execFileSync} from 'node:child_process'
import {mkdirSync,chmodSync,copyFileSync,readFileSync,writeFileSync,readdirSync,rmSync,statSync,existsSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {createHash} from 'node:crypto'
import path from 'node:path'

function verify(exe,cwd){
 return new Promise(resolve=>{
  const child=spawn(exe,[],{cwd,stdio:'pipe'});let done=false,pv=false
  const finish=ok=>{if(done)return;done=true;clearTimeout(timer);child.kill('SIGKILL');resolve(ok)}
  const timer=setTimeout(()=>finish(false),15000)
  child.on('error',()=>finish(false));child.on('close',()=>finish(false));child.stdin.on('error',()=>finish(false));child.stderr.resume()
  const send=s=>child.stdin.write(s+'\n')
  createInterface({input:child.stdout}).on('line',raw=>{
   const l=raw.trim()
   if(l==='uciok')send('setoption name Threads value 1\nsetoption name Hash value 16\nsetoption name EvalFile value '+path.join(cwd,'pikafish.nnue')+'\nisready')
   if(l==='readyok')send('position startpos\ngo depth 3')
   if(/\bscore (?:cp|mate) -?\d+.*?\bpv [a-i][0-9][a-i][0-9]/.test(l))pv=true
   if(l.startsWith('bestmove '))finish(pv&&/^bestmove [a-i][0-9][a-i][0-9]/.test(l))
  })
  send('uci')
 })
}
try{
 const cwd=path.resolve(process.env.PIKAFISH_DIR||'pika')
 if(existsSync(path.join(cwd,'engine'))&&existsSync(path.join(cwd,'pikafish.nnue'))&&await verify(path.join(cwd,'engine'),cwd)){
  console.log('Pikafish already verified');process.exit(0)
 }
 // Pin the tested release: avoid GitHub API rate limits and unexpected binary formats.
 const rel={tag_name:'Pikafish-2026-09-06'}
 const asset={name:'Pikafish.2026-09-06.7z',size:53603424,digest:'sha256:41952bbfe2520faceb5902c69e6ab4845cc999841d2b49a95cc1be7867a25e5b',browser_download_url:'https://github.com/official-pikafish/Pikafish/releases/download/Pikafish-2026-09-06/Pikafish.2026-09-06.7z'}
 console.log('Pikafish',rel.tag_name,asset.name)
 // Allow an optional pre-downloaded official archive for a reproducible local test.
 const buf=process.env.PIKAFISH_ARCHIVE?readFileSync(process.env.PIKAFISH_ARCHIVE):Buffer.from(await fetch(asset.browser_download_url,{signal:AbortSignal.timeout(150000)}).then(r=>{if(!r.ok)throw Error('Archive HTTP '+r.status);return r.arrayBuffer()}))
 if(buf.length!==asset.size||asset.digest&&asset.digest!=='sha256:'+createHash('sha256').update(buf).digest('hex'))throw Error('Invalid release')
 writeFileSync('pika.archive',buf)
 const bin=createRequire(import.meta.url)('7zip-bin').path7za
 chmodSync(bin,0o755)
 execFileSync(bin,['x','pika.archive','-opika-tmp','-y'],{stdio:'ignore',timeout:120000})
 const files=readdirSync('pika-tmp',{recursive:true}).map(x=>path.resolve('pika-tmp',x)).filter(x=>statSync(x).isFile())
 const net=files.find(x=>/pikafish\.nnue$/i.test(x))||files.find(x=>/\.nnue$/i.test(x))
 if(!net)throw Error('No NNUE in archive')
 const linux=files.filter(x=>/linux/i.test(x)&&!/(arm|android|riscv|\.nnue|\.txt|\.md|\.exe|\.dll|\.sh)/i.test(x))
 // Prefer baseline x86-64; verify each candidate on the actual host rather than assuming AVX support.
 const score=x=>{let n=path.basename(x).toLowerCase();let a=['sse41-popcnt','sse41','ssse3','sse2','avx2','bmi2','avx512'];let i=a.findIndex(k=>n.includes(k));return i<0?10:i}
 linux.sort((a,b)=>score(a)-score(b))
 mkdirSync(cwd,{recursive:true})
 rmSync(path.join(cwd,'engine'),{force:true});rmSync(path.join(cwd,'version.json'),{force:true})
 copyFileSync(net,path.join(cwd,'pikafish.nnue'))
 for(const exe of linux){
  try{
   chmodSync(exe,0o755)
   if(!await verify(exe,cwd))continue
   copyFileSync(exe,path.join(cwd,'engine'));chmodSync(path.join(cwd,'engine'),0o755)
   writeFileSync(path.join(cwd,'version.json'),JSON.stringify({tag:rel.tag_name,asset:asset.name,binary:path.basename(exe)}))
   console.log('Pikafish verified:',path.basename(exe));break
  }catch(e){console.warn('Candidate:',path.basename(exe),e.message)}
 }
 if(!readdirSync(cwd).includes('engine'))throw Error('No working Pikafish binary')
}catch(e){console.warn('Pikafish unavailable; local fallback remains available:',e.message)}
finally{rmSync('pika.archive',{force:true});rmSync('pika-tmp',{recursive:true,force:true})}
