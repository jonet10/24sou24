import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Next.js 16 static export on Windows writes RSC segment payloads to nested
// directories (`route/__next.hash/route/__PAGE__.txt`) while the client router
// requests a flat, dot-separated file (`route/__next.hash.route.__PAGE__.txt`).
// Create flat aliases without changing the original payloads. See upstream
// vercel/next.js issue #85374.

const outDir = fileURLToPath(new URL('../out', import.meta.url));

function* walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

function findSegmentDirectories(directory, found = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(directory, entry.name);
    if (entry.name.startsWith('__next.')) found.push(full);
    else findSegmentDirectories(full, found);
  }
  return found;
}

if (!fs.existsSync(outDir)) {
  console.log('fix-static-export: dossier out absent, rien à corriger.');
  process.exit(0);
}

let created = 0;
let unchanged = 0;

for (const segmentDir of findSegmentDirectories(outDir)) {
  for (const file of walk(segmentDir)) {
    const relative = path.relative(segmentDir, file).split(path.sep).join('.');
    const target = path.join(path.dirname(segmentDir), `${path.basename(segmentDir)}.${relative}`);
    if (fs.existsSync(target)) {
      if (fs.readFileSync(target).equals(fs.readFileSync(file))) {
        unchanged += 1;
      } else {
        throw new Error(`Alias conflicting : ${target}`);
      }
      continue;
    }
    fs.copyFileSync(file, target);
    created += 1;
  }
}

console.log(`fix-static-export: ${created} alias créé(s), ${unchanged} déjà présent(s).`);
