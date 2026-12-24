import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdirSync,chmodSync,copyFileSync,writeFileSync,readdirSync,rmSync,statSync} from 'node:fs'
import {createHash} from 'node:crypto'
import path from 'node:path'
try{
const rel=await fetch('https://api.github.com/repos/official-pikafish/Pikafish/releases/latest',{signal:AbortSignal.timeout(20000)}).then(r=>r.json())
const asset=rel.assets.filter(a=>/\.(7z|zip)$/i.test(a.name)&&!/android|windows|macos/i.test(a.name)).sort((a,b)=>b.size-a.size)[0]
if(!asset||!asset.browser_download_url.startsWith('https://github.com/official-pikafish/Pikafish/releases/download/'))throw Error('No Linux archive')
console.log('Pikafish',rel.tag_name,asset.name)
const buf=Buffer.from(await fetch(asset.browser_download_url,{signal:AbortSignal.timeout(120000)}).then(r=>r.arrayBuffer()))
if(buf.length!==asset.size||asset.digest&&asset.digest!=='sha256:'+createHash('sha256').update(buf).digest('hex'))throw Error('Invalid release')
writeFileSync('pika.archive',buf)
const bin=createRequire(import.meta.url)('7zip-bin').path7za
chmodSync(bin,0o755)
execFileSync(bin,['x','pika.archive','-opika-tmp','-y'])
const files=readdirSync('pika-tmp',{recursive:true}).map(x=>path.resolve('pika-tmp',x))
const net=files.find(x=>/pikafish\.nnue$/i.test(x))
const linux=files.filter(x=>/linux/i.test(x)&&!/(arm|android|riscv)/i.test(x)&&statSync(x).isFile())
mkdirSync('pika',{recursive:true})
copyFileSync(net,'pika/pikafish.nnue')
for(const cpu of ['sse41-popcnt','sse41','ssse3','sse2','avx2','bmi2','64']){
 const exe=linux.find(x=>path.basename(x).toLowerCase().endsWith('-'+cpu))
 if(!exe)continue
 try{
 chmodSync(exe,0o755)
 const out=execFileSync(exe,[],{cwd:'pika',input:'uci\nposition startpos\ngo depth 1\nquit\n',timeout:12000,encoding:'utf8'})
 if(!out.includes('uciok')||!out.includes('bestmove'))continue
 copyFileSync(exe,'pika/engine');chmodSync('pika/engine',0o755);console.log('Ready',cpu);break
 }catch{}
}
if(!readdirSync('pika').includes('engine'))throw Error('No working Pikafish binary')
}catch(e){console.warn('Local analysis fallback:',e.message)}
finally{rmSync('pika.archive',{force:true});rmSync('pika-tmp',{recursive:true,force:true})}
