// ------------------------------------------------------------------
// package-zip.mjs - builds the deliverable ZIP (source + assets + docs)
//
//   npm run zip   ->  dist/saicic-vs-vucic.zip
//
// Excludes node_modules, .git and data/ (the ZIP contains
// package.json + package-lock.json so `npm install` restores deps).
// ------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'dist');
const OUT = path.join(OUT_DIR, 'saicic-vs-vucic.zip');

fs.mkdirSync(OUT_DIR, { recursive: true });
if (fs.existsSync(OUT)) fs.unlinkSync(OUT);

// everything tracked by git + any untracked-but-whitelisted files
const include = [
  'package.json',
  'package-lock.json',
  '.env.example',
  '.gitignore',
  'README.md',
  'config',
  'server',
  'public',
  'test',
  'scripts',
  'docs',
];

const missing = include.filter((p) => !fs.existsSync(path.join(ROOT, p)));
if (missing.length) {
  console.error('Missing paths for packaging:', missing);
  process.exit(1);
}

try {
  execSync(`zip -r -q "${OUT}" ${include.join(' ')} -x "public/uploads/*"`, { cwd: ROOT, stdio: 'inherit' });
} catch {
  // fallback: use node's zip via tar if `zip` binary is unavailable
  console.error('zip binary not found - trying bsdtar/tar fallback');
  execSync(`tar -acf "${OUT.replace(/\.zip$/, '.tar.gz')}" ${include.join(' ')} -X .gitignore`, { cwd: ROOT, stdio: 'inherit' });
  process.exit(0);
}

const size = (fs.statSync(OUT).size / 1048576).toFixed(2);
const count = execSync(`unzip -l "${OUT}" | tail -1`, { encoding: 'utf8' }).trim();
console.log(`\nZIP created: ${OUT}`);
console.log(`size: ${size} MB`);
console.log(`${count}`);
