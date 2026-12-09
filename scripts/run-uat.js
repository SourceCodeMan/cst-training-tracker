'use strict';
// Runs the end-user journeys, always writes the HTML report, and exits with the tests' status.
// Plain Node so it behaves the same on Windows, macOS and Linux.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const root = path.join(__dirname, '..');
const run = spawnSync(process.execPath, ['--no-warnings', '--test', '--test-concurrency=1', 'tests/e2e/journeys.test.js'], { cwd: root, stdio: 'inherit' });
spawnSync(process.execPath, ['scripts/uat-report.js'], { cwd: root, stdio: 'inherit' });
process.exit(run.status ?? 1);
