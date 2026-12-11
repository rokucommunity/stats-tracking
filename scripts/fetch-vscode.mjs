// Records today's totals for every extension in vscode-extensions.json: installs and updates from the public
// Marketplace API, plus downloads from Open VSX. Both only report running totals (no history), so history builds
// up one snapshot per run.
//
// Usage: node scripts/fetch-vscode.mjs
import { loadExtensions, loadSnapshots, saveSnapshots } from './vscode-common.mjs';

const today = new Date().toISOString().slice(0, 10);

for (const { id: extensionId } of loadExtensions()) {
    const res = await fetch('https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            accept: 'application/json;api-version=3.0-preview.1',
            'user-agent': 'rokucommunity-stats-tracking'
        },
        // filterType 7 = extension name; flags 256 = include statistics
        body: JSON.stringify({ filters: [{ criteria: [{ filterType: 7, value: extensionId }] }], flags: 256 })
    });
    if (!res.ok) {
        throw new Error(`${res.status} ${res.statusText} from the Marketplace for ${extensionId}`);
    }
    const ext = (await res.json()).results?.[0]?.extensions?.[0];
    if (!ext) {
        throw new Error(`Marketplace returned no extension for ${extensionId}`);
    }
    const stats = Object.fromEntries(ext.statistics.map(s => [s.statisticName, s.value]));
    const openVsxDownloads = await getOpenVsxDownloads(extensionId);

    const data = loadSnapshots(extensionId);
    data.snapshots[today] = {
        installs: Math.round(stats.install ?? 0),
        updateCount: Math.round(stats.updateCount ?? 0),
        downloadCount: Math.round(stats.downloadCount ?? 0),
        ratingCount: Math.round(stats.ratingcount ?? 0),
        averageRating: Number((stats.averagerating ?? 0).toFixed(3)),
        openVsxDownloads,
        source: 'marketplace-api'
    };
    saveSnapshots(data);
    const s = data.snapshots[today];
    console.log(`[${extensionId}] ${today}: ${s.installs} Marketplace installs, ${s.updateCount} updates, ${s.openVsxDownloads ?? 'n/a'} Open VSX downloads`);
}

/**
 * Open VSX is the registry Cursor, Windsurf, VSCodium and other VS Code forks install from, so its users never
 * show up in the Marketplace's numbers. It reports one running download total (which includes updates).
 */
async function getOpenVsxDownloads(extensionId) {
    const [namespace, name] = extensionId.split('.');
    const res = await fetch(`https://open-vsx.org/api/${namespace}/${name}`, { headers: { 'user-agent': 'rokucommunity-stats-tracking' } });
    if (res.status === 404) {
        return undefined;
    }
    if (!res.ok) {
        throw new Error(`${res.status} ${res.statusText} from Open VSX for ${extensionId}`);
    }
    return (await res.json()).downloadCount;
}
