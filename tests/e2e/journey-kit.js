'use strict';
// Helpers for end-user journey tests. Each journey is a story told from one person's point of view;
// every step() saves a screenshot and a caption so scripts/uat-report.js can build a report that
// non-developers can read and sign off.
const fs = require('node:fs');
const path = require('node:path');

const OUT = process.env.UAT_DIR || path.join(__dirname, '..', '..', 'test-results', 'journeys');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function recorder(title, persona) {
  const dir = path.join(OUT, slug(title));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const steps = [];
  const save = (status, error) => fs.writeFileSync(path.join(dir, 'journey.json'), JSON.stringify({ title, persona, status, error: error ? String(error.message || error).split('\n')[0] : null, steps, at: new Date().toISOString() }, null, 2));
  return {
    async step(page, caption) {
      const file = String(steps.length + 1).padStart(2, '0') + '.png';
      await page.waitForTimeout(150); // let toasts/animations settle so the picture matches what a person sees
      await page.screenshot({ path: path.join(dir, file) });
      steps.push({ caption, file });
    },
    done: () => save('passed'),
    failed: (e) => save('failed', e),
  };
}

/** Wrap a node:test test so the journey file is written whether it passes or fails. */
function journey(test, title, persona, fn) {
  test(title, async () => {
    const rec = recorder(title, persona);
    try { await fn(rec); rec.done(); } catch (e) { rec.failed(e); throw e; }
  });
}

module.exports = { journey, OUT };
