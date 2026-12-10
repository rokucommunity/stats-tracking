// Pulls daily npm download counts for every package in packages.json and stores them in data/downloads/*.json.
// The first run backfills as far as npm keeps history (2015-01-10); later runs only fetch the most recent days.
//
// Usage:
//   node scripts/fetch.mjs              incremental update of every package
//   node scripts/fetch.mjs --full       re-download the full history of every package
//   node scripts/fetch.mjs <name> ...   only update the named packages
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data', 'downloads');

/** npm keeps no download data before this date */
const API_FLOOR = '2015-01-10';
/** npm rejects ranges longer than 18 months */
const MAX_SPAN_DAYS = 540;
/** npm sometimes revises the last few days after first reporting them, so always re-fetch this many days */
const REFETCH_DAYS = 7;

const args = process.argv.slice(2);
const full = args.includes('--full');
const only = args.filter(a => !a.startsWith('--'));

const packages = JSON.parse(fs.readFileSync(path.join(root, 'packages.json'), 'utf8'));
const targets = only.length > 0 ? packages.filter(p => only.includes(p)) : packages;
if (targets.length === 0) {
    console.error(`No matching packages. Known packages: ${packages.join(', ')}`);
    process.exit(1);
}

fs.mkdirSync(dataDir, { recursive: true });

// npm's stats are in UTC and a day is complete only once it has ended, so stop at yesterday (UTC)
const end = addDays(toDate(new Date()), -1);

let failures = 0;
for (const name of targets) {
    try {
        await updatePackage(name);
    } catch (e) {
        failures++;
        console.error(`[${name}] FAILED: ${e.message}`);
    }
}
if (failures > 0) {
    process.exit(1);
}

async function updatePackage(name) {
    const file = path.join(dataDir, `${fileNameFor(name)}.json`);
    const existing = !full && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const days = existing?.days ?? {};

    const known = Object.keys(days).sort();
    let start = known.length > 0 ? addDays(known[known.length - 1], -REFETCH_DAYS) : API_FLOOR;
    if (start < API_FLOOR) {
        start = API_FLOOR;
    }
    if (start > end) {
        console.log(`[${name}] already up to date`);
        return;
    }

    let fetched = 0;
    for (let chunkStart = start; chunkStart <= end; chunkStart = addDays(chunkStart, MAX_SPAN_DAYS)) {
        let chunkEnd = addDays(chunkStart, MAX_SPAN_DAYS - 1);
        if (chunkEnd > end) {
            chunkEnd = end;
        }
        const result = await getJson(`https://api.npmjs.org/downloads/range/${chunkStart}:${chunkEnd}/${name}`);
        for (const { day, downloads } of result.downloads ?? []) {
            days[day] = downloads;
            fetched++;
        }
    }

    // drop the zero-filled days npm returns from before the package was first published
    const sorted = Object.keys(days).sort();
    const firstNonZero = sorted.findIndex(d => days[d] > 0);
    const kept = firstNonZero === -1 ? [] : sorted.slice(firstNonZero);

    const out = { package: name, days: {} };
    for (const d of kept) {
        out.days[d] = days[d];
    }
    fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
    console.log(`[${name}] fetched ${fetched} days (${start} to ${end}); ${kept.length} days on file since ${kept[0] ?? 'n/a'}`);
}

async function getJson(url, attempt = 1) {
    // npm rate-limits aggressively; spacing requests out avoids most 429s
    await new Promise(r => setTimeout(r, 500));
    const res = await fetch(url, { headers: { 'user-agent': 'rokucommunity-stats-tracking' } });
    if (res.ok) {
        return res.json();
    }
    // a package that has never been downloaded in this range comes back as a 404 with an error body
    if (res.status === 404) {
        const body = await res.json().catch(() => ({}));
        if (/no stats for this package for this range/i.test(body.error ?? '')) {
            return { downloads: [] };
        }
        throw new Error(`404 for ${url}: ${JSON.stringify(body)}`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
        const wait = 2 ** attempt * 1000;
        console.warn(`  ${res.status} from npm, retrying in ${wait / 1000}s`);
        await new Promise(r => setTimeout(r, wait));
        return getJson(url, attempt + 1);
    }
    throw new Error(`${res.status} ${res.statusText} for ${url}`);
}

function fileNameFor(name) {
    return name.replace('/', '__');
}

function toDate(d) {
    return d.toISOString().slice(0, 10);
}

function addDays(date, n) {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return toDate(d);
}
