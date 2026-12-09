'use strict';
// Builds test-results/uat-report.html from the journey screenshots so a non-developer can review
// every step of every end-user journey (and see at a glance what failed).
const fs = require('node:fs');
const path = require('node:path');
const { OUT } = require('../tests/e2e/journey-kit');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const journeys = fs.existsSync(OUT) ? fs.readdirSync(OUT).map((d) => path.join(OUT, d, 'journey.json')).filter(fs.existsSync).map((f) => ({ dir: path.basename(path.dirname(f)), ...JSON.parse(fs.readFileSync(f, 'utf8')) })) : [];
const passed = journeys.filter((j) => j.status === 'passed').length;
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CST tracker: end-user journeys</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f4f6f9;color:#1b2430}header{background:#1f3a5f;color:#fff;padding:1rem 1.5rem}main{padding:1rem 1.5rem;max-width:1300px}
section{background:#fff;border:1px solid #d5dce5;border-radius:10px;padding:1rem;margin-bottom:1.2rem}.ok{color:#1d6b2f}.bad{color:#b3261e}
.steps{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:1rem}figure{margin:0}figure img{width:100%;border:1px solid #ccc;border-radius:6px}figcaption{font-size:.9rem;margin-top:.3rem}
.sign{margin-top:.6rem;color:#5d6b7b}</style></head><body><header><h1 style="margin:0">End-user journeys</h1><div>${passed}/${journeys.length} passed · generated ${esc(new Date().toLocaleString())}</div></header><main>
${journeys.map((j) => `<section><h2 class="${j.status === 'passed' ? 'ok' : 'bad'}">${j.status === 'passed' ? '✓' : '✗'} ${esc(j.title)}</h2><p><strong>Who:</strong> ${esc(j.persona)}</p>
${j.error ? `<p class="bad"><strong>Failed:</strong> ${esc(j.error)}</p>` : ''}
<div class="steps">${j.steps.map((s, i) => `<figure><img loading="lazy" src="journeys/${esc(j.dir)}/${esc(s.file)}" alt="${esc(s.caption)}"><figcaption><strong>${i + 1}.</strong> ${esc(s.caption)}</figcaption></figure>`).join('')}</div>
<p class="sign">Reviewer sign-off: ☐ looks right ☐ needs changes — notes: ____________________</p></section>`).join('')}
</main></body></html>`;
fs.writeFileSync(path.join(OUT, '..', 'uat-report.html'), html);
console.log(`UAT report: ${path.relative(process.cwd(), path.join(OUT, '..', 'uat-report.html'))} (${passed}/${journeys.length} journeys passed)`);
