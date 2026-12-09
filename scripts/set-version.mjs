#!/usr/bin/env node
// Usage: node scripts/set-version.mjs 0.2.0   (then commit, and tag it v0.2.0)
import { fileURLToPath } from 'node:url';
import { setVersion } from './versions.mjs';

const version = process.argv[2]?.replace(/^v/, '');
if (!version) {
  console.error('Usage: node scripts/set-version.mjs <version>   e.g. 0.2.0');
  process.exit(1);
}

try {
  const changed = setVersion(fileURLToPath(new URL('..', import.meta.url)), version);
  console.log(changed.length ? `Set ${version} in:\n${changed.map((f) => `  ${f}`).join('\n')}` : `Already at ${version}.`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
