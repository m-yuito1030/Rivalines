// Usage: PLAYWRIGHT=<path> THREE=<three package dir> node run.cjs <rail|subway> <out.png> <out.json> [port]
// rail: draws the designs listed in the game's trainDesigns.json; subway: designs 1000-1029. The JSON keeps the other keys of the existing file ("kinds" / "names").
const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require(process.env.PLAYWRIGHT||'playwright');
const three=process.env.THREE||path.join(__dirname,'node_modules/three');
const mode=process.argv[2],port=+(process.argv[5]||5350);
const root=path.join(__dirname,'..','..','src','shared','data');
const old=JSON.parse(fs.readFileSync(path.join(root,mode==='rail'?'trainDesigns.json':'subwayDesigns.json'),'utf8'));
const ids=Object.keys(old.designs).map(Number).sort((a,b)=>a-b);
const type=f=>f.endsWith('.js')?'text/javascript':f.endsWith('.json')?'application/json':'text/html';
const srv=http.createServer((q,s)=>{const u=decodeURIComponent(q.url.split('?')[0]);if(u==='/ids.json'){s.writeHead(200,{'content-type':'application/json'});return s.end(JSON.stringify(ids))}
 const f=u.startsWith('/three/')?path.join(three,u.slice(7)):path.join(__dirname,u==='/'?'gen.html':u);fs.readFile(f,(e,d)=>{if(e){s.writeHead(404);return s.end()}s.writeHead(200,{'content-type':type(f)});s.end(d)})}).listen(port,async()=>{
 const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
 const p=await b.newPage({viewport:{width:400,height:400}});p.on('pageerror',e=>console.log('err',String(e).slice(0,300)));p.on('console',m=>console.log(m.text().slice(0,200)));
 await p.goto(`http://127.0.0.1:${port}/?mode=${mode}${process.env.LIMIT?'&limit='+process.env.LIMIT:''}`,{waitUntil:'commit'});await p.waitForFunction('window.done',null,{timeout:3000000});
 const r=await p.evaluate(()=>window.RESULT);fs.writeFileSync(process.argv[3],Buffer.from(r.png.split(',')[1],'base64'));
 const out={...old,designs:r.meta};fs.writeFileSync(process.argv[4],JSON.stringify(out));console.log('ok',r.w,r.h,Object.keys(r.meta).length);await b.close();srv.close()});
