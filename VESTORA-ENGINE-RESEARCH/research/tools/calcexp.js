const { chromium } = require('playwright');
const fs=require('fs');
const cases = JSON.parse(process.argv[2]);
(async () => {
  const b = await chromium.launch(); const page = await b.newPage();
  await page.goto('https://vestora.mpix.ai/tools/valuasi-wajar', { waitUntil: 'networkidle' });
  const nums = page.locator('input[type=number]');
  const out=[];
  for (const c of cases) {
    for (let i=0;i<7;i++){ await nums.nth(i).fill(String(c[i])); }
    await page.waitForTimeout(400);
    const t = await page.evaluate(()=>document.body.innerText);
    const m = {};
    const tot = t.match(/Nilai wajar gabungan · (\d) dari 4 metode berlaku\s*\n?\s*(Rp [\d.\-]+|—|[^\n]*)/); m.combined = tot && tot.slice(1).join('|');
    for (const k of ['Graham','DCF 2 tahap','Peter Lynch','Gordon \\(DDM\\)']) { const r = t.match(new RegExp(k+'\\t([^\\t]*)\\t([^\\t]*)\\t([^\\t]*)')); m[k.replace(/\\/g,'')] = r && r[1]; }
    const sens = t.split('Diskonto \\ tumbuh')[1]; m.sens = sens && sens.split('\n').slice(0,6).join(' / ');
    out.push({in:c, ...m}); 
  }
  console.log(JSON.stringify(out,null,1));
  await b.close();
})();
