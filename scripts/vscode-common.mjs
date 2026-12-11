import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const vscodeDataDir = path.join(root, 'data', 'vscode');

/**
 * Entries in vscode-extensions.json are either an id string or { id, formerIds }, where formerIds are ids the
 * extension was published under before (the install counter carries over when a listing moves publishers).
 * @returns {{ id: string, formerIds: string[] }[]}
 */
export function loadExtensions() {
    return JSON.parse(fs.readFileSync(path.join(root, 'vscode-extensions.json'), 'utf8'))
        .map(e => typeof e === 'string' ? { id: e, formerIds: [] } : { id: e.id, formerIds: e.formerIds ?? [] });
}

export function loadSnapshots(extensionId) {
    const file = path.join(vscodeDataDir, `${extensionId}.json`);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { extension: extensionId, snapshots: {} };
}

export function saveSnapshots(data) {
    fs.mkdirSync(vscodeDataDir, { recursive: true });
    const sorted = {};
    for (const date of Object.keys(data.snapshots).sort()) {
        sorted[date] = data.snapshots[date];
    }
    data.snapshots = sorted;
    fs.writeFileSync(path.join(vscodeDataDir, `${data.extension}.json`), JSON.stringify(data, null, 2) + '\n');
}
