// usage: BTDATA=... node grid8.js out.json
const B=require('./backtest.js');const {run,stats,STRATS,S,ihC,ihIdx,sma}=B;
const up=(f,i)=>f.ma50[i]>f.ma200[i]&&f.c[i]>f.ma50[i];
const E={
 leader:(f,i)=>(STRATS.hi52(f,i,{vm:1.5})||STRATS.breakout55(f,i,{vm:1.5})),
 b55:(f,i)=>STRATS.breakout55(f,i,{vm:1.5}),
 trend:(f,i)=>up(f,i)&&f.c[i]>f.ma20[i]&&f.ma20[i]>f.ma50[i],
 dip2:(f,i)=>up(f,i)&&f.rsi2[i]<10,
 dip5:(f,i)=>up(f,i)&&f.rsi2[i]<5&&f.c[i]>f.ma200[i],
 rev:(f,i)=>up(f,i)&&f.rsi2[i-1]<15&&f.c[i]>f.h[i-1],
 ma50touch:(f,i)=>f.ma50[i]>f.ma200[i]&&f.l[i]<=f.ma50[i]&&f.c[i]>f.ma50[i]&&f.c[i]>f.o[i],
 any200:(f,i)=>f.c[i]>f.ma200[i]&&f.rsi2[i]<5,
 rsi2all:(f,i)=>f.rsi2[i]<5,
};
for(const k in E)STRATS['E_'+k]=E[k];
const X=[{sk:2,tk:1,H:10},{sk:2,tk:1.5,H:20},{sk:3,tk:1,H:10},{sk:3,tk:1.5,H:20},{sk:3,tk:2,H:30},{sk:4,tk:1.5,H:30},{sk:2,tk:null,H:10,mr:true},{sk:3,tk:null,H:10,mr:true},{sk:3,tk:null,H:20,pc:0.02},{sk:3,tk:null,H:20,pc:0.03},{sk:2,tk:null,H:30,trail:true}];
const P=[['2021-06-01','2022-12-31'],['2023-01-01','2024-05-31'],['2024-06-01','2025-06-30'],['2025-07-01','2026-12-31']];
const out={};
for(const k in E)for(const tv of [5e9,2e10])for(const reg of ['none','50','200'])for(const rs of [null,0.05,0.15])X.forEach((ex,xi)=>{
 out[[k,tv,reg,rs,xi].join(',')]=P.map(([a,b])=>{const s=stats(run('E_'+k,{},ex,a,b,tv,reg,rs));return [s.n,s.win,s.avg]})});
require('fs').writeFileSync(process.argv[2],JSON.stringify(out));console.log(Object.keys(out).length);
