// Usage: PLAYWRIGHT=<path> THREE=<three package dir> node run.cjs <out.png> <out.json> [port]   (PAGE=danchi.html for the housing-complex blocks; QUERY='?kh=6&ko=14' or '?kd=10' draws only the first designs)
const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require(process.env.PLAYWRIGHT||'playwright');
const three=process.env.THREE||path.join(__dirname,'node_modules/three');
const port=+(process.argv[4]||5380);
const type=f=>f.endsWith('.js')?'text/javascript':f.endsWith('.json')?'application/json':'text/html';
const srv=http.createServer((q,s)=>{const u=decodeURIComponent(q.url.split('?')[0]);
 const f=u.startsWith('/three/')?path.join(three,u.slice(7)):path.join(__dirname,u==='/'?(process.env.PAGE||'gen.html'):u);fs.readFile(f,(e,d)=>{if(e){s.writeHead(404);return s.end()}s.writeHead(200,{'content-type':type(f)});s.end(d)})}).listen(port,async()=>{
 const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
 const p=await b.newPage({viewport:{width:400,height:400}});p.on('pageerror',e=>{console.log('err',String(e).slice(0,300));process.exit(1)});p.on('console',m=>console.log(m.text().slice(0,200)));
 await p.goto(`http://127.0.0.1:${port}/${process.env.QUERY||''}`,{waitUntil:'commit'});await p.waitForFunction('window.done',null,{timeout:14400000});
 const r=await p.evaluate(()=>window.RESULT);fs.writeFileSync(process.argv[2],Buffer.from(r.png.split(',')[1],'base64'));
 fs.writeFileSync(process.argv[3],JSON.stringify(r.meta));console.log('ok',r.w,r.h,'done');await b.close();srv.close()});
