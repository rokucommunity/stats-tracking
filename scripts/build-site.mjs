// Bundles everything in data/ (plus events.json) into docs/data.js, which docs/index.html reads.
// It's a .js file rather than .json so the page also works when opened straight from disk (file://).
//
// Usage: node scripts/build-site.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadExtensions } from './vscode-common.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

const npm = [];
for (const name of readJson('packages.json')) {
    const file = `data/downloads/${name.replace('/', '__')}.json`;
    if (!fs.existsSync(path.join(root, file))) {
        console.warn(`No data yet for ${name}; run npm run fetch`);
        continue;
    }
    const { days } = readJson(file);
    const dates = Object.keys(days).sort();
    if (dates.length === 0) {
        continue;
    }
    // dense array from the first date so the page doesn't have to ship every date string
    const counts = [];
    for (let d = dates[0]; d <= dates[dates.length - 1]; d = addDays(d, 1)) {
        counts.push(days[d] ?? 0);
    }
    npm.push({ name, start: dates[0], counts });
}

const vscode = [];
for (const { id: extension } of loadExtensions()) {
    const file = `data/vscode/${extension}.json`;
    if (!fs.existsSync(path.join(root, file))) {
        continue;
    }
    const { snapshots } = readJson(file);
    vscode.push({
        extension,
        // [date, marketplace installs, source, marketplace updates, open vsx downloads]; later fields are null when unknown
        snapshots: Object.keys(snapshots).sort().map(date => {
            const s = snapshots[date];
            return [date, s.installs, s.source, s.updateCount ?? null, s.openVsxDownloads ?? null];
        })
    });
}

const events = fs.existsSync(path.join(root, 'events.json')) ? readJson('events.json') : [];

const payload = { generatedAt: new Date().toISOString(), npm, vscode, events };
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs', 'data.js'), `window.STATS = ${JSON.stringify(payload)};\n`);
console.log(`Wrote docs/data.js: ${npm.length} npm packages, ${vscode.length} VS Code extensions, ${events.length} events`);

function addDays(date, n) {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}
