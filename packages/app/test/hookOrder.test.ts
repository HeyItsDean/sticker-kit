import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A hook below an early `return` runs on some renders and not others, and React crashes the
 * whole screen ("Rendered more hooks than during the previous render", error 310). The
 * sticker details sheet did that in v0.38.0. Components are checked as plain text here
 * because tests run without a DOM; e2e/inspector.py opens the sheet in a real browser.
 */
describe('hooks in components', () => {
  const dir = join(__dirname, '../src/components');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.tsx'))) {
    it(`${file} calls no hook after an early return`, () => {
      const lines = readFileSync(join(dir, file), 'utf8').split('\n');
      let early = -1;
      lines.forEach((line, i) => {
        // An early return at the top level of a component body: two-space indent, `if (...) return`.
        if (early < 0 && /^ {2}if \(.*\) return\b/.test(line)) early = i;
        if (early >= 0 && /^ {2}(const .*= )?use[A-Z]\w*\(/.test(line)) {
          throw new Error(`${file}:${i + 1} calls a hook after the early return on line ${early + 1}`);
        }
        // A new top-level function starts a new component.
        if (/^(export )?function /.test(line)) early = -1;
      });
      expect(early).toBeGreaterThanOrEqual(-1);
    });
  }
});
