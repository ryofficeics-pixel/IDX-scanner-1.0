const D=JSON.parse(require('fs').readFileSync(process.env.BTDATA||'.replay-cache/momentum-data.json'));
const ih=D['^JKSE'];delete D['^JKSE'];
const ihIdx=new Map(ih.map((r,i)=>[r.d,i]));
const ihC=ih.map(r=>r.c);
function sma(a,n,i){if(i<n-1)return null;let s=0;for(let k=i-n+1;k<=i;k++)s+=a[k];return s/n}
function prep(rows){const n=rows.length,c=rows.map(r=>r.c),h=rows.map(r=>r.h),l=rows.map(r=>r.l),v=rows.map(r=>r.v),tv=rows.map(r=>r.rc*r.v);
 const f={c,h,l,v,o:rows.map(r=>r.o),d:rows.map(r=>r.d),ma5:[],ma10:[],ma20:[],ma50:[],ma200:[],atr:[],rsi2:[],rsi14:[],v20:[],tv20:[],hh20:[],hh55:[],hh252:[],ll10:[],rng:[]};
 let tr=[];let ag2=0,al2=0,ag14=0,al14=0;
 for(let i=0;i<n;i++){f.ma5[i]=sma(c,5,i);f.ma10[i]=sma(c,10,i);f.ma20[i]=sma(c,20,i);f.ma50[i]=sma(c,50,i);f.ma200[i]=sma(c,200,i);
  tr[i]=i?Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])):h[i]-l[i];f.atr[i]=sma(tr,14,i);
  f.v20[i]=i>=20?sma(v,20,i-1):null;f.tv20[i]=sma(tv,20,i);
  f.hh20[i]=i>=20?Math.max(...h.slice(i-20,i)):null;f.hh55[i]=i>=55?Math.max(...h.slice(i-55,i)):null;f.hh252[i]=i>=252?Math.max(...h.slice(i-252,i)):null;
  f.ll10[i]=i>=10?Math.min(...l.slice(i-10,i)):null;f.rng[i]=h[i]-l[i];
  if(i){const g=Math.max(c[i]-c[i-1],0),lo=Math.max(c[i-1]-c[i],0);
   ag2=i<=2?ag2+g/2:(ag2*1+g)/2;al2=i<=2?al2+lo/2:(al2*1+lo)/2;f.rsi2[i]=i>=2?(al2===0?100:100-100/(1+ag2/al2)):null;
   ag14=i<=14?ag14+g/14:(ag14*13+g)/14;al14=i<=14?al14+lo/14:(al14*13+lo)/14;f.rsi14[i]=i>=14?(al14===0?100:100-100/(1+ag14/al14)):null}}
 return f}
const S={};for(const k in D){if(D[k].length>300)S[k]=prep(D[k])}
// ihsg regime
const ihMa50=ihC.map((_,i)=>sma(ihC,50,i)),ihMa200=ihC.map((_,i)=>sma(ihC,200,i));
function ihOk(d,mode){const i=ihIdx.get(d);if(i==null)return false;if(mode==='none')return true;if(mode==='50')return ihC[i]>ihMa50[i];return ihC[i]>ihMa200[i]}
function ihRet(d,n){const i=ihIdx.get(d);if(i==null||i<n)return null;return ihC[i]/ihC[i-n]-1}
const FEE_B=0.0015,FEE_S=0.0025;
function slip(tv){return tv>=2e10?0.001:tv>=5e9?0.0025:0.005}
// exits: stop k*ATR from entry, target m*ATR (or null), max hold H, optional exitMA (close>ma5 for MR)
function trade(f,i,ex){const e=i+1;if(e>=f.c.length)return null;const entry=f.o[e];const a=f.atr[i];
 const stop=entry-ex.sk*a,tgt=ex.tk?entry+ex.tk*a:null;let px=null,j;
 for(j=e;j<Math.min(f.c.length,e+ex.H);j++){
  if(j>e&&f.o[j]<=stop){px=f.o[j];break} if(f.l[j]<=stop){px=stop;break}
  if(tgt){if(j>e&&f.o[j]>=tgt){px=f.o[j];break} if(f.h[j]>=tgt){px=tgt;break}}
  if(ex.mr&&f.c[j]>f.ma5[j]){px=f.c[j];break}
  if(ex.pc&&f.c[j]>=entry*(1+ex.pc)){px=f.c[j];break}
  if(ex.trail&&f.c[j]<f.ma10[j]&&j>e){px=f.c[j];break}}
 if(px==null){if(j>=f.c.length)return null;px=f.c[j-1]}
 const s=slip(f.tv20[i]);const r=(px*(1-s)*(1-FEE_S))/(entry*(1+s)*(1+FEE_B))-1;return {r,days:j-e+1,d:f.d[i]}}
const STRATS={
 breakout:(f,i,p)=>f.c[i]>f.hh20[i]&&f.v[i]>=p.vm*f.v20[i]&&f.c[i]>f.ma50[i]&&f.ma50[i]>f.ma200[i]&&(f.c[i]-f.l[i])>=0.6*f.rng[i]&&f.c[i]/f.c[i-1]-1<0.15,
 breakout55:(f,i,p)=>f.c[i]>f.hh55[i]&&f.v[i]>=p.vm*f.v20[i]&&f.ma50[i]>f.ma200[i]&&(f.c[i]-f.l[i])>=0.6*f.rng[i]&&f.c[i]/f.c[i-1]-1<0.15,
 hi52:(f,i,p)=>f.c[i]>=0.95*f.hh252[i]&&f.c[i]>f.ma20[i]&&f.ma20[i]>f.ma50[i]&&f.ma50[i]>f.ma200[i]&&f.v[i]>=p.vm*f.v20[i]&&f.c[i]>f.o[i],
 rsi2:(f,i,p)=>f.c[i]>f.ma200[i]&&f.rsi2[i]<p.r2,
 pullback:(f,i,p)=>f.ma20[i]>f.ma50[i]&&f.ma50[i]>f.ma200[i]&&f.l[i]<=f.ma20[i]*1.01&&f.c[i]>f.ma20[i]&&f.c[i]>f.o[i]&&f.rsi14[i]>=40&&f.rsi14[i]<=60,
 bowOld:(f,i,p)=>{const dd=1-f.c[i]/Math.max(...f.h.slice(i-63,i+1));const dm=f.c[i]/f.ma50[i]-1;return f.c[i]>f.ma200[i]&&f.rsi14[i]<40&&dm>=-0.03&&dm<=0.02&&dd>=0.10&&dd<=0.20&&f.v[i]>=1.3*f.v20[i]},
 bowLoose:(f,i,p)=>{const dm=f.c[i]/f.ma50[i]-1;return f.c[i]>f.ma200[i]&&f.rsi14[i]<45&&dm>=-0.03&&dm<=0.03},
 squeeze:(f,i,p)=>{const a=f.atr[i],a50=sma(f.atr,50,i);return a50&&a<0.75*a50&&f.c[i]>f.hh20[i]&&f.ma50[i]>f.ma200[i]&&f.v[i]>=p.vm*f.v20[i]},
 random:(f,i,p)=>((i*2654435761)%97)<3,
};
const EXITS={
 swing:{sk:2,tk:4,H:15}, trail:{sk:2,tk:null,H:30,trail:true}, short:{sk:1.5,tk:2,H:7}, mr:{sk:3,tk:null,H:10,mr:true}};
function run(name,p,ex,from,to,minTv,reg,rsTop){const res=[];
 for(const k in S){const f=S[k];for(let i=252;i<f.c.length-1;i++){const d=f.d[i];if(d<from||d>to)continue;
  if(!(f.tv20[i]>=minTv))continue; if(!ihOk(d,reg))continue;
  if(rsTop){const ir=ihRet(d,63);if(ir==null||f.c[i]/f.c[i-63]-1-ir<rsTop)continue}
  if(!STRATS[name](f,i,p))continue; const t=trade(f,i,ex);if(t){t.s=k;res.push(t);i+=t.days}}}
 return res}
function stats(t){if(!t.length)return {n:0};const r=t.map(x=>x.r);const m=r.reduce((a,b)=>a+b,0)/r.length;const sd=Math.sqrt(r.reduce((a,b)=>a+(b-m)**2,0)/r.length);
 const w=r.filter(x=>x>0);const gp=w.reduce((a,b)=>a+b,0),gl=-r.filter(x=>x<=0).reduce((a,b)=>a+b,0);
 return {n:r.length,win:+(w.length/r.length*100).toFixed(1),avg:+(m*100).toFixed(2),pf:+(gp/(gl||1e-9)).toFixed(2),t:+(m/(sd/Math.sqrt(r.length))).toFixed(2),days:+(t.reduce((a,b)=>a+b.days,0)/t.length).toFixed(1)}}
module.exports={run,stats,STRATS,EXITS,S,ihC,ihIdx,sma};
if(require.main===module){
 const [TR0,TR1,TE0,TE1]=['2021-06-01','2024-05-31','2024-06-01','2026-12-31'];
 const rows=[];
 for(const name of Object.keys(STRATS))for(const exn of Object.keys(EXITS))for(const reg of ['none','50'])for(const rs of [null,0.05]){
  const p={vm:1.5,r2:10};const tr=stats(run(name,p,EXITS[exn],TR0,TR1,5e9,reg,rs));const te=stats(run(name,p,EXITS[exn],TE0,TE1,5e9,reg,rs));
  rows.push([name,exn,reg,rs?'rs':'-',tr.n,tr.win,tr.avg,tr.pf,tr.t,'|',te.n,te.win,te.avg,te.pf,te.t].join('\t'))}
 console.log('strat\texit\treg\trs\tTRn\twin\tavg%\tpf\tt\t|\tTEn\twin\tavg%\tpf\tt');console.log(rows.join('\n'))}
