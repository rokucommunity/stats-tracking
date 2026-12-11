// One-off: recover historical install totals for each VS Code extension from Wayback Machine snapshots
// of its Marketplace page. Safe to re-run; it skips dates that already have a snapshot.
//
// Usage: node scripts/backfill-vscode-wayback.mjs
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { loadExtensions, loadSnapshots, saveSnapshots } from './vscode-common.mjs';

for (const { id: extensionId, formerIds } of loadExtensions()) {
    // captures of the page under any id the extension has had; the install counter carries across publishers
    const captures = [];
    for (const pageId of [extensionId, ...formerIds]) {
        const url = `marketplace.visualstudio.com/items?itemName=${pageId}`;
        // one capture per day at most
        const cdxUrl = `http://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(url)}&output=json&filter=statuscode:200&collapse=timestamp:8&fl=timestamp`;
        const rows = await (await plainGet(cdxUrl)).json();
        console.log(`[${extensionId}] ${rows.length - 1} archived captures of ${pageId}`);
        for (const [ts] of rows.slice(1)) {
            captures.push({ ts, pageUrl: url });
        }
    }

    for (const { ts, pageUrl } of captures) {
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
        const res = await plainGet(url);
        if (res.status !== 429 || attempt >= 5) {
            return res;
        }
        const wait = 30_000 * attempt;
        console.warn(`  rate-limited by the Wayback Machine, waiting ${wait / 1000}s`);
        await sleep(wait);
    }
}

/**
 * GET with only minimal headers. The Wayback Machine answers Node's built-in fetch() (which adds browser-style
 * sec-fetch/accept-language headers) with 429s, but serves the same URL fine to a plain client like curl.
 * Follows redirects and un-gzips the body.
 */
function plainGet(url, redirects = 5) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('https:') ? https : http;
        const req = client.get(url, { headers: { 'user-agent': 'rokucommunity-stats-tracking', 'accept-encoding': 'gzip' } }, res => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
                res.resume();
                resolve(plainGet(new URL(res.headers.location, url).toString(), redirects - 1));
                return;
            }
            const stream = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res;
            const chunks = [];
            stream.on('data', c => chunks.push(c));
            stream.on('end', () => {
                const body = Buffer.concat(chunks).toString('utf8');
                resolve({ status: res.statusCode, text: async () => body, json: async () => JSON.parse(body) });
            });
            stream.on('error', reject);
        });
        req.on('error', reject);
        req.setTimeout(60_000, () => req.destroy(new Error('timed out')));
    });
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
