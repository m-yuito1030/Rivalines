// Usage: PLAYWRIGHT=<path> THREE=<path to the three package> node run.cjs <out.png> <out.json>
// Serves gen.html with three.js, renders the sheet in headless Chromium and writes the PNG and the cell list.
const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require(process.env.PLAYWRIGHT||'playwright');
const three=process.env.THREE||path.join(__dirname,'node_modules/three');
const type=f=>f.endsWith('.js')?'text/javascript':'text/html';
const srv=http.createServer((q,s)=>{const u=decodeURIComponent(q.url.split('?')[0]);const f=u.startsWith('/three/')?path.join(three,u.slice(7)):path.join(__dirname,u==='/'?'gen.html':u);fs.readFile(f,(e,d)=>{if(e){s.writeHead(404);return s.end()}s.writeHead(200,{'content-type':type(f)});s.end(d)})}).listen(5322,async()=>{
 const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
 const p=await b.newPage({viewport:{width:400,height:400}});p.on('pageerror',e=>console.log('err',String(e).slice(0,300)));p.on('console',m=>console.log(m.text().slice(0,200)));
 await p.goto('http://127.0.0.1:5322/',{waitUntil:'commit'});await p.waitForFunction('window.done',null,{timeout:3000000});
 const r=await p.evaluate(()=>window.RESULT);fs.writeFileSync(process.argv[2],Buffer.from(r.png.split(',')[1],'base64'));fs.writeFileSync(process.argv[3],JSON.stringify({scale:r.scale,w:r.w,h:r.h,cells:r.cells}));
 console.log('ok',r.w,r.h,r.cells.length);await b.close();srv.close()});
