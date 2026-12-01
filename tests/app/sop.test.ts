import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// The guide people open from Settings, About (public/sop.html). Its words in <b> are words on the screen, so they must still be there; its
// links must lead somewhere; every part of the app must be in it; and it may load nothing from elsewhere.
const ROOT = new URL('../../', import.meta.url).pathname;
const html = readFileSync(`${ROOT}public/sop.html`, 'utf8');
const plain = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function sources(dir: string): string {
  return readdirSync(dir).map((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'i18n' ? '' : sources(p);
    return /\.tsx?$/.test(f) ? readFileSync(p, 'utf8') : '';
  }).join('\n');
}
const app = sources(`${ROOT}src`).replace(/\\'/g, "'");

test('guide: every word in bold is a text of the app, whole', () => {
  const labels = [...new Set([...html.matchAll(/<b>(.*?)<\/b>/g)].map((m) => plain(m[1]!)))];
  assert.ok(labels.length > 100);
  const gone = labels.filter((l) => !['\'', '"', '`'].some((q) => app.includes(`${q}${l}${q}`)));
  assert.deepEqual(gone, [], `not in the app any more: ${gone.join(', ')}`);
});

test('guide: every link inside it leads to a part of it, and no id is used twice', () => {
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of html.matchAll(/href="#([^"]*)"/g)) assert.ok(ids.includes(m[1]!), `#${m[1]}`);
});

test('guide: every part of Settings and every feature is in it', () => {
  const titles = [...readFileSync(`${ROOT}src/features/settings/settingsSections.ts`, 'utf8').matchAll(/title: '([^']+)'/g)].map((m) => m[1]!);
  assert.ok(titles.length >= 13);
  const text = plain(html).toLowerCase();
  for (const t of [...titles, 'Plan', 'Net worth', 'Udhaar', 'Insights', 'Cash flow', 'Circle', 'Shared goals']) assert.ok(text.includes(t.toLowerCase()), t);
});

test('guide: it loads only the app\'s own files, and holds no script or style of its own', () => {
  assert.equal(/(?:src|href)="(?:https?:)?\/\//.test(html), false);
  assert.equal(/<script>|<style|style="|onclick=/.test(html), false);
  for (const m of html.matchAll(/(?:src|href)="\.\/([^"#]+)"/g)) if (m[1] !== 'settings/about') assert.ok(statSync(`${ROOT}public/${m[1]}`).isFile(), m[1]);
});

test('guide: Settings, About opens it', () => {
  assert.ok(readFileSync(`${ROOT}src/features/settings/parts/AboutCard.tsx`, 'utf8').includes('href="./sop.html"'));
});

test('guide: it says how many procedures it has', () => {
  const n = [...html.matchAll(/<article /g)].length;
  assert.ok(html.includes(`: ${n} procedures.`), String(n));
});

test('guide: every picture is there, belongs to a step, says what it shows, and is not downloaded with the app', () => {
  const shown = [...html.matchAll(/<img src="\.\/sop\/([^"]+)" width="(\d+)" height="(\d+)" loading="lazy" alt="Screenshot: [^"]{5,}"><\/li>/g)].map((m) => m[1]!);
  const files = readdirSync(`${ROOT}public/sop`);
  assert.ok(shown.length > 200, String(shown.length));
  assert.equal(shown.length, [...html.matchAll(/<img /g)].length);
  assert.deepEqual([...shown].sort(), files.sort());
  assert.ok(files.reduce((n, f) => n + statSync(`${ROOT}public/sop/${f}`).size, 0) < 6_000_000);
  assert.ok(readFileSync(`${ROOT}vite.config.ts`, 'utf8').includes("!f.startsWith('sop/')"));
});
