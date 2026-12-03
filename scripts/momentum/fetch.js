const fs=require('fs');
const syms=require('../../data/idx-symbols.json').slice(Number(process.env.FROM||0),Number(process.env.TO||300)).map(r=>r.symbol).concat(['^JKSE']);
const out={};let i=0;
async function one(s){const y=s==='^JKSE'?s:s+'.JK';
 for(let a=0;a<3;a++){try{const r=await fetch(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=6y&interval=1d&events=split,div`,{headers:{'User-Agent':'Mozilla/5.0'}});
  if(!r.ok){await new Promise(z=>setTimeout(z,1500));continue}
  const j=await r.json();const R=j.chart.result[0];const q=R.indicators.quote[0];const ac=R.indicators.adjclose?.[0]?.adjclose||[];
  const rows=[];for(let k=0;k<R.timestamp.length;k++){const c=q.close[k];if(c==null||q.open[k]==null)continue;const f=ac[k]?ac[k]/c:1;
   rows.push({d:new Date(R.timestamp[k]*1000+7*3600e3).toISOString().slice(0,10),o:q.open[k]*f,h:q.high[k]*f,l:q.low[k]*f,c:c*f,v:q.volume[k]||0,rc:c})}
  out[s]=rows;return}catch(e){await new Promise(z=>setTimeout(z,1500))}}}
(async()=>{const pool=[];for(const s of syms){pool.push(one(s));if(pool.length>=6){await Promise.all(pool);pool.length=0}}await Promise.all(pool);
fs.writeFileSync(process.argv[2] || '.replay-cache/momentum-data.json',JSON.stringify(out));console.log(Object.keys(out).length)})();
