// A small driver for the guide's screenshots: opens an installed Chrome without its window, with a profile of its own (never the person's),
// and talks to it directly, so no browser package is needed. Used by shots.ts only.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Page {
  go: (path: string, ms?: number) => Promise<void>;
  js: (code: string) => Promise<any>;
  shot: (file: string, target?: string, o?: { pad?: number; full?: boolean }) => Promise<{ w: number; h: number }>;
}

// What runs in the page: find things by the words on them, tap and type as a person would.
const HELPERS = `window.T = (() => {
  const still = new CSSStyleSheet(); still.replaceSync('*, *::before, *::after { transition: none !important; animation: none !important; }'); document.adoptedStyleSheets = [still];
  const vis = (e) => e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const root = () => [...document.querySelectorAll('dialog[open]')].at(-1) || document;
  const all = (q) => [...root().querySelectorAll(q)].filter(vis);
  const name = (e) => (e.getAttribute('aria-label') || '').trim();
  const btn = (t, i = 0) => { const b = all('button,a,[role=radio],summary,[role=button]'); const ex = b.filter((x) => x.textContent.trim() === t || name(x) === t); const st = b.filter((x) => x.textContent.trim().startsWith(t) || name(x).startsWith(t)); const inc = b.filter((x) => x.textContent.includes(t)); return (ex.length ? ex : st.length ? st : inc)[i]; };
  const field = (l, i = 0) => { const lab = all('label').filter((x) => x.textContent.trim().startsWith(l)); const a = lab.map((x) => x.control || x.querySelector('input,select,textarea')).filter(Boolean); const b = all('input,select,textarea').filter((x) => name(x).startsWith(l) || (x.placeholder || '').startsWith(l)); return (a.length ? a : b)[i]; };
  const text = (t, q = 'h1,h2,h3,h4,p,span,li,legend,label,summary,strong,b,small,div') => { const m = all(q).filter((x) => x.textContent.trim().startsWith(t)); return m.sort((x, y) => x.textContent.length - y.textContent.length)[0]; };
  const must = (e, what) => { if (!e) throw new Error('not on the page: ' + what + ' | ' + (root().querySelector('main') || root().body || root()).innerText.replace(/\\n+/g, ' / ').slice(0, 600)); return e; };
  const set = (el, v) => { const p = el.tagName === 'SELECT' ? HTMLSelectElement : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
  return {
    btn, field, text, all, root,
    tap: async (t, i) => { must(btn(t, i), t).click(); await sleep(450); },
    has: (t) => !!btn(t),
    tick: async (t) => { must(field(t), t).click(); await sleep(300); },
    type: async (l, v, i) => { const el = must(field(l, i), l); if (el.tagName === 'SELECT') { const o = [...el.options].find((x) => x.textContent.trim().startsWith(v)) || [...el.options].find((x) => x.value === v); v = must(o, l + ' = ' + v).value; } set(el, v); await sleep(200); },
    box: (t) => { const e = must(text(t), t); return e.closest('section,fieldset,li,form,details,dialog,ul') || e; },
    must, sleep,
  };
})();`;

export async function openBrowser(base: string, at: string, init = ''): Promise<{ page: () => Promise<Page>; close: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'sop-'));
  const chrome = spawn(CHROME, ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise<string>((resolve, reject) => {
    let buf = '';
    chrome.stderr.on('data', (d) => { buf += d; const m = /ws:\/\/\S+/.exec(buf); if (m) resolve(m[0]); });
    chrome.on('exit', () => reject(new Error(buf)));
  });
  const ws = new WebSocket(url);
  await new Promise((r) => { ws.onopen = r; });
  let n = 0;
  const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  ws.onmessage = (m) => {
    const d = JSON.parse(String(m.data));
    const w = waiting.get(d.id);
    if (!w) return;
    waiting.delete(d.id);
    if (d.error) w.no(new Error(d.error.message)); else w.ok(d.result);
  };
  const send = (method: string, params: object = {}, sessionId?: string): Promise<any> => new Promise((ok, no) => { const id = ++n; waiting.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params, sessionId })); });

  async function page(): Promise<Page> {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (m: string, p: object = {}) => send(m, p, sessionId);
    await s('Page.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1.5, mobile: true });
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await s('Page.addScriptToEvaluateOnNewDocument', { source: `{ const R = Date, off = new R('${at}').getTime() - R.now(); window.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } }; try { if (!localStorage.getItem('sop.tour')) localStorage.setItem('money-log.tour', '99.0.0'); } catch {} window.open = () => null; } ${init}` });
    const js = async (code: string) => {
      const r = await s('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] ?? 'script failed');
      return r.result.value;
    };
    return {
      js,
      async go(path, ms = 1600) { await s('Page.navigate', { url: base + path }); await sleep(ms); await s('Runtime.evaluate', { expression: HELPERS }); },
      // The part of the screen around what is tapped, with a ring on it.
      async shot(file, target, o = {}) {
        const r = await js(`document.querySelectorAll('[class*=toast]').forEach((e) => { if (!${JSON.stringify(target ?? '')}.includes('toast')) e.style.visibility = ''; });
          const el = ${target ? `T.must(${target}, ${JSON.stringify(target)})` : 'null'};
          if (el) { el.scrollIntoView({ block: 'center' }); el.dataset.sop = el.style.cssText; el.style.outline = '3px solid #d4380d'; el.style.outlineOffset = '2px'; el.style.borderRadius ||= '10px'; document.activeElement && document.activeElement !== el && document.activeElement.blur && document.activeElement.blur(); }
          await T.sleep(160);
          const b = el ? el.getBoundingClientRect() : { top: 0, height: innerHeight };
          return { top: b.top, h: b.height, sx: scrollX, sy: scrollY };`);
        const want = o.full ? 812 : Math.min(812, Math.max(300, r.h + 2 * (o.pad ?? 120)));
        const top = o.full ? 0 : Math.max(0, Math.min(812 - want, r.top + r.h / 2 - want / 2));
        const { data } = await s('Page.captureScreenshot', { format: 'webp', quality: 62, clip: { x: r.sx, y: r.sy + top, width: 375, height: want, scale: 1 }, captureBeyondViewport: false });
        writeFileSync(file, Buffer.from(data, 'base64'));
        await js(`const el = document.querySelector('[data-sop]'); if (el) { el.style.cssText = el.dataset.sop; delete el.dataset.sop; }`); // not setAttribute: the page's security rule refuses that
        return { w: 375, h: Math.round(want) };
      },
    };
  }
  return { page, close: async () => { ws.close(); chrome.kill(); await sleep(400); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } };
}
