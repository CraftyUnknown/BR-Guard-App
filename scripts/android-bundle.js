// Describes the zipped pages for apps that are already installed: node scripts/android-bundle.js <zip> <version> <shell>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [zip, version, shell] = process.argv.slice(2);
const data = readFileSync(zip);
if (!/^\d+$/.test(version ?? '') || !shell) throw new Error('Usage: node scripts/android-bundle.js <zip> <version> <shell>');
writeFileSync('android.json', `${JSON.stringify({ version: Number(version), shell, size: data.length, sha256: createHash('sha256').update(data).digest('hex') })}\n`);
