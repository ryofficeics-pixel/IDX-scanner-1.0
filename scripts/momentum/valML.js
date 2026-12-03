const B=require('./backtest.js');const {run,stats,STRATS}=B;
STRATS.leader=(f,i,p)=>(STRATS.hi52(f,i,p)||STRATS.breakout55(f,i,p));
const P=[['2021-06-01','2022-12-31'],['2023-01-01','2024-05-31'],['2024-06-01','2025-06-30'],['2025-07-01','2026-12-31'],['2021-06-01','2026-12-31']];
for(const [s,rs] of [['leader',0.15],['random',0.15]]){const st=P.map(([a,b])=>{const t=run(s,{vm:1.5},{sk:2,tk:null,H:30,trail:true},a,b,5e9,'50',rs);const x=stats(t);x.worst=t.length?(Math.min(...t.map(q=>q.r))*100).toFixed(1):'-';return x});
 console.log(s,'\n  '+st.map((z,k)=>`${k<4?'P'+(k+1):'ALL'} n${z.n} win${z.win}% avg${z.avg} pf${z.pf} worst${z.worst}`).join('\n  '))}
