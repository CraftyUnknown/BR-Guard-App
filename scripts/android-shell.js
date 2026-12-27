// Prints what identifies the Android part of the app: its own files and the versions of the native
// libraries. Pages from another build only fit an installed app if this is the same.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { packages } = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const native = Object.entries(packages).filter(([name]) => name.startsWith('node_modules/@capacitor/')).map(([name, p]) => `${name}@${p.version}`);
const files = execFileSync('git', ['rev-parse', 'HEAD:android'], { encoding: 'utf8' }).trim();
console.log(createHash('sha256').update([files, ...native.sort()].join('\n')).digest('hex').slice(0, 12));
