// One-off: recover historical install totals for each VS Code extension from Wayback Machine snapshots
// of its Marketplace page. Safe to re-run; it skips dates that already have a snapshot.
//
// Usage: node scripts/backfill-vscode-wayback.mjs
import { loadExtensions, loadSnapshots, saveSnapshots } from './vscode-common.mjs';

for (const extensionId of loadExtensions()) {
    const pageUrl = `marketplace.visualstudio.com/items?itemName=${extensionId}`;
    // one capture per day at most
    const cdxUrl = `http://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(pageUrl)}&output=json&filter=statuscode:200&collapse=timestamp:8&fl=timestamp`;
    const rows = await (await fetch(cdxUrl)).json();
    const timestamps = rows.slice(1).map(r => r[0]);
    console.log(`[${extensionId}] ${timestamps.length} archived captures`);

    for (const ts of timestamps) {
        const date = `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`;
        if (loadSnapshots(extensionId).snapshots[date]) {
            continue;
        }
        try {
            // the id_ suffix returns the original page without the Wayback toolbar
            const res = await fetchWithBackoff(`http://web.archive.org/web/${ts}id_/https://${pageUrl}`);
            const html = await res.text();
            const installs = parseInstalls(html);
            if (installs === undefined) {
                console.warn(`  ${date}: no install count found in capture (HTTP ${res.status}, ${html.length} chars)`);
                continue;
            }
            // save after every capture so an interrupted run keeps its progress (and re-runs skip finished dates)
            const data = loadSnapshots(extensionId);
            data.snapshots[date] = { installs, source: 'wayback' };
            saveSnapshots(data);
            console.log(`  ${date}: ${installs} installs`);
        } catch (e) {
            console.warn(`  ${date}: ${e.message}`);
        }
        // the Wayback Machine rate-limits hard, so go slowly
        await sleep(5000);
    }
}

async function fetchWithBackoff(url) {
    for (let attempt = 1; ; attempt++) {
        const res = await fetch(url, { headers: { 'user-agent': 'rokucommunity-stats-tracking' } });
        if (res.status !== 429 || attempt >= 5) {
            return res;
        }
        const wait = 30_000 * attempt;
        console.warn(`  rate-limited by the Wayback Machine, waiting ${wait / 1000}s`);
        await sleep(wait);
    }
}

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

function parseInstalls(html) {
    // the page has carried the count in a couple of forms over the years
    const fromJson = /"statisticName":"install","value":([\d.]+)/.exec(html);
    if (fromJson) {
        return Math.round(Number(fromJson[1]));
    }
    const fromText = /installs-text[^>]*>\s*([\d,]+)\s*installs?/i.exec(html);
    if (fromText) {
        return Number(fromText[1].replace(/,/g, ''));
    }
    return undefined;
}
