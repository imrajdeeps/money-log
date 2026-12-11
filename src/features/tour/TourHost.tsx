import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { compareVersions, pickTour, replay } from '../../core/tour.ts';
import type { Tour, TourContext, TourKind, TourPage } from '../../core/tour.ts';
import type { Feature } from '../../core/featureKinds.ts';
import { isoDate } from '../../core/logic.ts';
import { loadTourSeen, saveTourSeen } from '../../data/tour.ts';
import { WelcomeFlow } from './WelcomeFlow.tsx';
import type { StartChoice } from './WelcomeFlow.tsx';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';
import { shortDate } from '../../core/format.ts';

// The guided tour: a dimmed page with a spotlight on the part being explained and a card beside it. It shows by itself once
// (the full tour to a new person, what is new to someone who already uses the app) and again whenever startTour() is called
// (from Settings, About). It is skippable at every step (Escape too), and moves the page behind it with `go`.
const listeners = new Set<(kind: TourKind) => void>();
export const startTour = (kind: TourKind) => listeners.forEach((l) => l(kind));

interface Rect { top: number; left: number; width: number; height: number }
const PAD = 6; // room round the spotlit part
const CARD_W = 360;

function findTarget(name: string | undefined): HTMLElement | null {
  if (!name) return null;
  // the same part can be in the page twice (a phone's bottom bar and a wide screen's header): the one that is showing
  return [...document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;
}

// "New in 1.33 · 25 Nov": the release and its day (2.1: what is new shows only this month's releases, each with its date).
function newsLabel(since: string, on: string | undefined): string {
  const version = since.replace(/\.0$/, '');
  return on ? tr('New in {0} · {1}', version, shortDate(on)) : tr('New in {0}', version);
}

export function TourHost({ version, ready, hasData, features, go, onStart }: Readonly<{ version: string; ready: boolean; hasData: boolean; features: ReadonlySet<Feature>; go: (to: TourPage) => void; onStart: (choice: StartChoice) => void }>) {
  // what the rules need: today (what is new is this month's) and the parts that are on (a part that is off has no card)
  const ctxRef = useRef<TourContext>({ today: isoDate(), on: features });
  ctxRef.current = { today: isoDate(), on: features };
  const [tour, setTour] = useState<Tour | null>(null);
  const [welcome, setWelcome] = useState(false); // a person new to the app gets the short welcome, not the long tour
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const goRef = useRef(go);
  goRef.current = go;
  const decided = useRef(false);
  const next = useRef<HTMLButtonElement>(null);

  // by itself, once the app is showing and nothing else (the PIN screen, a join link) is in the way
  useEffect(() => {
    if (!ready || decided.current) return;
    decided.current = true;
    const seen = loadTourSeen();
    const t = pickTour(seen, version, hasData, ctxRef.current);
    if (t?.kind === 'first') setWelcome(true);
    else if (t) { setTour(t); setI(0); } else if (seen === null || compareVersions(version, seen) > 0) saveTourSeen(version);
  }, [ready, version, hasData]);

  // when asked to
  useEffect(() => {
    const on = (kind: TourKind) => { const t = replay(kind, version, ctxRef.current); if (t.steps.length) { setTour(t); setI(0); } };
    listeners.add(on);
    return () => { listeners.delete(on); };
  }, [version]);

  const close = useCallback(() => { saveTourSeen(version); setTour(null); setRect(null); setWelcome(false); }, [version]);
  const step = tour?.steps[i];

  // show the page of the step, then find the part to point at (the page needs a moment to appear, so look for a little while)
  useEffect(() => {
    if (!step) return;
    if (step.go) goRef.current(step.go);
    let raf = 0;
    let frames = 0;
    let scrolled = false;
    let alive = true;
    const measure = () => {
      const el = findTarget(step.target);
      if (!el) { setRect(null); return; }
      if (!scrolled) { scrolled = true; el.scrollIntoView({ block: 'center' }); }
      const r = el.getBoundingClientRect();
      setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD });
    };
    const tick = () => {
      if (!alive) return;
      measure();
      if (++frames < 45) raf = requestAnimationFrame(tick);
    };
    tick();
    const again = () => measure();
    window.addEventListener('resize', again);
    window.addEventListener('scroll', again, true);
    next.current?.focus({ preventScroll: true });
    return () => { alive = false; cancelAnimationFrame(raf); window.removeEventListener('resize', again); window.removeEventListener('scroll', again, true); };
  }, [step]);

  if (welcome) return <WelcomeFlow onSkip={close} onStart={(c) => { close(); onStart(c); }} />;
  if (!tour || !step) return null;
  const last = i === tour.steps.length - 1;
  const forward = () => { if (last) close(); else setI(i + 1); };
  const back = () => { if (i > 0) setI(i - 1); };

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(CARD_W, vw - 24);
  let place: CSSProperties;
  if (rect) {
    const below = vh - (rect.top + rect.height);
    const left = Math.max(12, Math.min(rect.left + rect.width / 2 - w / 2, vw - w - 12));
    place = below >= 230 || below >= rect.top ? { top: rect.top + rect.height + 12, left, width: w } : { bottom: vh - rect.top + 12, left, width: w };
  } else {
    place = { bottom: vw < 900 ? 112 : '50%', left: '50%', width: Math.min(420, vw - 32), transform: vw < 900 ? 'translateX(-50%)' : 'translate(-50%, 50%)' }; // as on the design: above the tab bar on a phone
  }

  return (
    <div
      className={`fixed inset-0 z-[80] ${rect ? '' : 'bg-[rgba(12,17,14,0.45)]'}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); close(); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); forward(); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
      }}
    >
      {rect && (
        <div
          className="fixed pointer-events-none rounded-xl transition-[top,left,width,height] duration-200 [box-shadow:0_0_0_9999px_rgba(0,0,0,0.62),0_0_0_3px_var(--accent)]"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
        />
      )}
      <div className="fixed z-[81] bg-card text-ink rounded-[20px] p-5 flex flex-col gap-2.5 [box-shadow:0_12px_40px_rgba(0,0,0,0.25)]" style={place}>
        <p className="m-0 text-[12px] font-bold tracking-[0.06em] uppercase text-brand" aria-live="polite">{tour.kind === 'news' && step.since ? newsLabel(step.since, step.on) : tr('Step {0} of {1}', i + 1, tour.steps.length)}</p>
        <h2 id="tour-title" className="m-0 text-[20px] leading-[26px] font-bold">{tr(step.title)}</h2>
        <p className="m-0 text-[15px] leading-[22px] text-muted">{tr(step.text)}</p>
        <div className="flex items-center justify-end gap-2.5 pt-1.5">
          {i > 0 && <button type="button" className={ui.btn('outline', 'none', 'min-h-11 px-4 text-[15px]')} onClick={back}>{tr('Back')}</button>}
          <button type="button" className={ui.btn('outline', 'none', 'min-h-11 px-4 text-[15px]')} onClick={close}>{last ? tr('Close') : tr('Skip tour')}</button>
          <button ref={next} type="button" className={ui.btn('solid', 'none', 'min-h-11 px-[18px] text-[15px]')} onClick={forward}>{last ? tr('Done') : tr('Next')}</button>
        </div>
      </div>
    </div>
  );
}
