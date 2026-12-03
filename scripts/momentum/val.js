const B=require('./backtest.js');const {run,stats,STRATS,S}=B;
const rank=new Map(require('../../data/idx-symbols.json').map((r,i)=>[r.symbol,i]));
const BR=JSON.parse(require('fs').readFileSync(process.env.BREADTH_DATA||process.env.BTDATA||'.replay-cache/momentum-data.json'));delete BR['^JKSE'];
function breadth(topN){const cnt={},tot={};for(const k in BR){if(rank.get(k)>=topN)continue;const c=BR[k].map(r=>r.c);let s=0;for(let i=0;i<c.length;i++){s+=c[i];if(i>=50)s-=c[i-50];if(i<200)continue;const d=BR[k][i].d;tot[d]=(tot[d]||0)+1;if(c[i]>s/50)cnt[d]=(cnt[d]||0)+1}}
 const dates=Object.keys(tot).sort();const a={};dates.forEach((d,j)=>a[d]={v:tot[d]>30?(cnt[d]||0)/tot[d]:0,j});return {a,dates}}
function mk(topN,th){const {a,dates}=breadth(topN);return (f,i)=>{const d=f.d[i];const x=a[d];if(!x||x.j<5)return false;const p=a[dates[x.j-5]].v;
 return x.v>=th&&x.v>=p&&f.ma50[i]>f.ma200[i]&&f.c[i]>f.ma50[i]&&f.c[i]>f.ma20[i]&&f.ma20[i]>f.ma50[i]}}
STRATS.v300=mk(300,0.55);STRATS.v100=mk(100,0.55);STRATS.v50=mk(50,0.55);
const P=[['2021-06-01','2022-12-31'],['2023-01-01','2024-05-31'],['2024-06-01','2025-06-30'],['2025-07-01','2026-12-31'],['2021-06-01','2026-12-31']];
const show=(lbl,s,ex,rs,tv)=>{const st=P.map(([a,b])=>{const t=run(s,{},ex,a,b,tv||5e9,'50',rs);const x=stats(t);const w=t.filter(q=>q.r>0),l=t.filter(q=>q.r<=0);
 x.aw=w.length?(w.reduce((p,q)=>p+q.r,0)/w.length*100).toFixed(1):'-';x.al=l.length?(l.reduce((p,q)=>p+q.r,0)/l.length*100).toFixed(1):'-';x.worst=t.length?(Math.min(...t.map(q=>q.r))*100).toFixed(1):'-';return x});
 console.log(lbl,'\n  '+st.map((z,k)=>`${k<4?'P'+(k+1):'ALL'} n${z.n} win${z.win}% avg${z.avg} pf${z.pf} avgWin${z.aw} avgLoss${z.al} worst${z.worst} hold${z.days}`).join('\n  '))};
const ex={sk:6,tk:1.5,H:60};
for(const s of ['v300','v100','v50'])show(s+' rs25',s,ex,0.25);
show('v100 rs15','v100',ex,0.15);
show('v100 rs25 sk5 H40','v100',{sk:5,tk:1.5,H:40},0.25);
