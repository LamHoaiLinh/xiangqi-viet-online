// Install a compatible official Pikafish binary and its matching NNUE.
// Releases are pinned and verified by SHA-256 before extracting.
import {createRequire} from 'node:module'
import {spawn,execFileSync} from 'node:child_process'
import {mkdirSync,chmodSync,copyFileSync,readFileSync,writeFileSync,readdirSync,rmSync,statSync,existsSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {createHash} from 'node:crypto'
import path from 'node:path'
const releases=[
 ['2026-09-06',53603424,'41952bbfe2520faceb5902c69e6ab4845cc999841d2b49a95cc1be7867a25e5b',38],
 ['2025-06-23',47381120,'0bcca441327c547772475665fe3763fda826064411f23ad042511785c11a36b5',34],
 ['2024-08-31',24633413,'57f2ae2242fce6d4e789942011e086001ebb44f3ac8e308d9abebf12ba01bda5',29]
]
const cwd=path.resolve(process.env.PIKAFISH_DIR||'pika')
const glibc=process.report.getReport().header.glibcVersionRuntime||''
const minor=Number(glibc.split('.')[1])||0
let lastFailure=''
function verify(exe){
 return new Promise(resolve=>{
  const child=spawn(exe,[],{cwd,stdio:'pipe'});let done=false,pv=false,err=''
  const finish=(ok,reason='')=>{if(done)return;done=true;clearTimeout(timer);child.kill('SIGKILL');if(!ok){lastFailure=reason+(err?' '+err.trim().slice(-300):'');console.warn('Candidate rejected:',path.basename(exe),lastFailure)}resolve(ok)}
  const timer=setTimeout(()=>finish(false,'UCI timeout'),20000)
  child.on('error',e=>finish(false,e.message));child.on('close',(code,signal)=>finish(false,'exit '+code+' '+(signal||'')));child.stdin.on('error',e=>finish(false,e.message));child.stderr.on('data',d=>{err=(err+String(d)).slice(-500)})
  const send=s=>child.stdin.write(s+'\n')
  createInterface({input:child.stdout}).on('line',raw=>{
   const l=raw.trim()
   if(l==='uciok')send('setoption name Threads value 1\nsetoption name Hash value 16\nsetoption name EvalFile value '+path.join(cwd,'pikafish.nnue')+'\nisready')
   if(l==='readyok')send('position startpos\ngo depth 3')
   if(/\bscore (?:cp|mate) -?\d+.*?\bpv [a-i][0-9][a-i][0-9]/.test(l))pv=true
   if(l.startsWith('bestmove '))finish(pv&&/^bestmove [a-i][0-9][a-i][0-9]/.test(l),'No valid bestmove/PV')
  })
  send('uci')
 })
}
console.log('Pikafish host glibc:',glibc||'unknown')
mkdirSync(cwd,{recursive:true})
if(existsSync(path.join(cwd,'engine'))&&existsSync(path.join(cwd,'pikafish.nnue'))&&await verify(path.join(cwd,'engine'),cwd)){
 console.log('Pikafish already verified');process.exit(0)
}
rmSync(path.join(cwd,'engine'),{force:true});rmSync(path.join(cwd,'version.json'),{force:true})
let installed=false
for(const [date,size,digest,min] of releases){
 if(process.env.PIKAFISH_RELEASE&&process.env.PIKAFISH_RELEASE!==date)continue
 if(minor&&minor<min){console.log('Skip',date,'requires glibc 2.'+min);continue}
 try{
  const tag='Pikafish-'+date,name='Pikafish.'+date+'.7z',url='https://github.com/official-pikafish/Pikafish/releases/download/'+tag+'/'+name
  console.log('Installing',tag)
  const buf=process.env.PIKAFISH_ARCHIVE?readFileSync(process.env.PIKAFISH_ARCHIVE):Buffer.from(await fetch(url,{signal:AbortSignal.timeout(120000)}).then(r=>{if(!r.ok)throw Error('Archive HTTP '+r.status);return r.arrayBuffer()}))
  if(buf.length!==size||digest!==createHash('sha256').update(buf).digest('hex'))throw Error('Archive checksum mismatch')
  writeFileSync('pika.archive',buf)
  const bin=createRequire(import.meta.url)('7zip-bin').path7za
  chmodSync(bin,0o755);execFileSync(bin,['x','pika.archive','-opika-tmp','-y'],{stdio:'ignore',timeout:120000})
  const files=readdirSync('pika-tmp',{recursive:true}).map(x=>path.resolve('pika-tmp',x)).filter(x=>statSync(x).isFile())
  const net=files.find(x=>/pikafish\.nnue$/i.test(x))||files.find(x=>/\.nnue$/i.test(x))
  if(!net)throw Error('No NNUE in archive')
  const linux=files.filter(x=>/linux/i.test(x)&&!/(arm|android|riscv|\.nnue|\.txt|\.md|\.exe|\.dll|\.sh)/i.test(x))
  // AVX2 first for older releases, then portable SSE4.1; universal for 2026.
  const score=x=>{let n=path.basename(x).toLowerCase();let a=['universal','avx2','sse41-popcnt','sse41','ssse3','sse2','bmi2','avx512'];let i=a.findIndex(k=>n.includes(k));return i<0?20:i}
  linux.sort((a,b)=>score(a)-score(b))
  copyFileSync(net,path.join(cwd,'pikafish.nnue'))
  for(const exe of linux){
   try{chmodSync(exe,0o755);if(!await verify(exe))continue
    copyFileSync(exe,path.join(cwd,'engine'));chmodSync(path.join(cwd,'engine'),0o755)
    writeFileSync(path.join(cwd,'version.json'),JSON.stringify({tag,asset:name,binary:path.basename(exe),glibc}))
    console.log('Pikafish verified:',tag,path.basename(exe));installed=true;break
   }catch(e){lastFailure=e.message}
  }
  if(installed)break
  throw Error(lastFailure||'No working Linux binary')
 }catch(e){lastFailure=e.message;console.warn('Release unavailable:',date,lastFailure)}
 finally{rmSync('pika.archive',{force:true});rmSync('pika-tmp',{recursive:true,force:true})}
}
if(!installed)console.warn('Pikafish unavailable; local fallback remains available:',lastFailure||'No compatible release for glibc '+glibc)
