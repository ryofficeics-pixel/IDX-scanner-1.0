const B=require('./backtest.js');const {run,stats,STRATS}=B;
STRATS.leader=(f,i,p)=>(STRATS.hi52(f,i,p)||STRATS.breakout55(f,i,p));
const ex={sk:2,tk:null,H:30,trail:true};
for(const s of ['leader','random'])for(const tv of [5e9,1e10]){const o=[s,tv];
 for(const [a,b] of [['2021-06-01','2024-05-31'],['2024-06-01','2026-12-31'],['2022-01-01','2022-12-31'],['2023-01-01','2023-12-31'],['2024-01-01','2024-12-31'],['2025-01-01','2025-12-31'],['2026-01-01','2026-12-31']]){const r=run(s,{vm:1.5},ex,a,b,tv,'50',0.15);const st=stats(r);
 const sorted=r.map(x=>x.r).sort((x,y)=>x-y);o.push(`${a.slice(0,4)}-${b.slice(2,4)} n${st.n} win${st.win} avg${st.avg} pf${st.pf} med${sorted.length?(sorted[sorted.length>>1]*100).toFixed(1):'-'} hold${st.days}`)}
 console.log(o.join('\n  '))}
