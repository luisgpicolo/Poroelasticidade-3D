const { chromium } = require('D:/Temp/tcc-slides/pw/node_modules/playwright-core');
(async()=>{const br=await chromium.launch({channel:'msedge'});
for(const n of process.argv.slice(2)){const p=await br.newPage({viewport:{width:760,height:600},deviceScaleFactor:3});p.on('pageerror',e=>console.log(n,e.message));
await p.goto('file:///D:/Desktop/Poro3D/tcc-assets/revisada/fontes/'+n+'.html');const el=await p.$('svg');
const rep=await p.evaluate(()=>{const ts=[...document.querySelectorAll('text')],b=ts.map(t=>t.getBoundingClientRect()),o=[];const s=document.querySelector('svg').getBoundingClientRect();
ts.forEach((t,i)=>{if(b[i].left<0||b[i].right>s.right||b[i].bottom>s.bottom)o.push('OUT '+t.textContent);for(let j=i+1;j<ts.length;j++){const x=Math.min(b[i].right,b[j].right)-Math.max(b[i].left,b[j].left),y=Math.min(b[i].bottom,b[j].bottom)-Math.max(b[i].top,b[j].top);if(x>1&&y>4)o.push('OVER '+t.textContent+' x '+ts[j].textContent)}});return o});
await el.screenshot({path:'D:/Desktop/Poro3D/tcc-assets/revisada/'+n+'.png'});console.log(n,rep.join(' | '));await p.close();}
await br.close();})();
