const { chromium } = require('playwright');
const fs = require('fs');
const paths = process.argv.slice(2);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ userAgent: 'Mozilla/5.0 (research; low-rate)' });
  const log = {};
  for (const p of paths) {
    const page = await ctx.newPage();
    const reqs = [];
    page.on('response', async r => {
      const u = r.url(); const ct = r.headers()['content-type'] || '';
      if (/_next\/static|\.(png|webp|css|woff2?|svg|ico)/.test(u)) return;
      const e = { url: u, status: r.status(), method: r.request().method(), ct };
      if (/json/.test(ct)) { try { e.body = (await r.text()).slice(0, 20000); } catch {} }
      reqs.push(e);
    });
    try { await page.goto('https://vestora.mpix.ai' + p, { waitUntil: 'networkidle', timeout: 45000 }); } catch (e) { reqs.push({ err: String(e) }); }
    await page.waitForTimeout(2000);
    const text = await page.evaluate(() => document.body.innerText);
    const name = p.replace(/[\/?=&]/g, '_') || 'root';
    fs.writeFileSync(`pages/${name}.txt`, text);
    log[p] = reqs;
    await page.close();
    await new Promise(r => setTimeout(r, 2500));
  }
  fs.writeFileSync(`pages/net_${Date.now()}.json`, JSON.stringify(log, null, 1));
  await b.close();
})();
