import { useMemo, useState } from 'react';
import { useApp } from '../../data/context.tsx';
import { cashMoves, earliestStart, firstFlowDay, withStart, workAccounts } from '../../core/accounts.ts';
import type { WorthItem } from '../../core/goals.ts';
import { shortDate } from '../../core/format.ts';
import { fmtINR, isValidDate, parseAmount } from '../../core/logic.ts';
import type { WorthView } from './useWorth.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// 2.4.1: count a cash or bank account's payments from a day of your choice (the owner: "give an option to select a date from which the
// amount should start caculating"). What it held at the start of that day must be typed: an assumed 0 is wrong for almost everyone. The
// preview is what the app really works out; below zero is not saved.

type From = 'today' | 'first' | 'pick';
/** What was typed: nothing yet (null), 0, or an amount with at most two decimals. */
const readOpening = (text: string): number | null => {
  const t = text.trim();
  if (t === '') return null;
  return /^0+([.,]0+)?$/.test(t) ? 0 : parseAmount(t);
};
const signedINR = (n: number): string => (n < 0 ? `−${fmtINR(-n)}` : fmtINR(n));

export function StartForm({ item, view, onDone }: Readonly<{ item: WorthItem; view: WorthView; onDone: () => void }>) {
  const app = useApp();
  const cash = useMemo(() => cashMoves(app.settlements, app.goals, app.me), [app.settlements, app.goals, app.me]);
  const cards = useMemo(() => ({ cards: app.cards, view: app.cardView }), [app.cards, app.cardView]);
  const limit = earliestStart(app.goals); // what moves the accounts changed then: earlier payments may be counted in another account
  const found = useMemo(() => firstFlowDay(app.goals, item.id, view.entries, app.me, view.today, cash, cards), [app.goals, item.id, view.entries, app.me, view.today, cash, cards]);
  const first = found !== null && limit !== null && found < limit ? limit : found;
  const [from, setFrom] = useState<From>(first ? 'first' : 'today');
  const [picked, setPicked] = useState(view.today);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const day = { today: view.today, first: first ?? view.today, pick: picked }[from];
  const opening = readOpening(text);
  const okDay = isValidDate(day) && day <= view.today && (limit === null || day >= limit);
  const w = useMemo(() => (opening === null || !okDay ? null : workAccounts(withStart(app.goals, item.id, day, opening), view.entries, app.me, view.today, cash, cards)[item.id]),
    [opening, okDay, app.goals, item.id, day, view.entries, app.me, view.today, cash, cards]);
  const below = w ? w.value < 0 : false;
  const save = async () => {
    if (!okDay) return setError(limit ? tr('Choose a day from {0} up to today.', shortDate(limit)) : tr('Choose a day up to today.'));
    if (opening === null) return setError(tr('Type what it held at the start of that day, also when it was 0.'));
    setBusy(true);
    const problem = await app.startAccount(item.id, day, opening, view.auto);
    setBusy(false);
    if (problem) return setError(problem);
    app.toast(tr('{0} counts payments from {1} now', item.n, shortDate(day)));
    onDone();
  };
  const choice = (k: From, label: string) => <button type="button" className={ui.chipTick} aria-pressed={from === k} onClick={() => { setFrom(k); setError(''); }}>{label}</button>;
  return (
    <div className="flex flex-col gap-3.5">
      <fieldset className={ui.chipsBare}>
        <legend>{tr('Count payments from')}</legend>
        {choice('today', tr('Today'))}
        {first && choice('first', tr('My first payment'))}
        {choice('pick', tr('Pick a date'))}
      </fieldset>
      {from === 'first' && first && <p className={ui.hint}>{first === found ? tr('The first payment that reaches it is on {0}.', shortDate(first)) : tr('From {0}: what moves your accounts changed that day, so earlier payments may be counted in another account.', shortDate(first))}</p>}
      {from === 'pick' && <label className={ui.fieldBare}><span>{tr('Day')}</span><input type="date" value={picked} min={limit ?? undefined} max={view.today} onChange={(e) => { setPicked(e.target.value); setError(''); }} /></label>}
      <div>
        <label className={ui.fieldBare}><span>{tr('What it held at the start of {0}', shortDate(day))}</span><input inputMode="decimal" className="text-right" placeholder={tr('Type it, also when it was 0')} value={text} onChange={(e) => { setText(e.target.value); setError(''); }} /></label>
        <p className={ui.hint}>{tr('From your bank’s statement or app.')}</p>
      </div>
      {w && opening !== null && (
        <div className={ui.msg(below ? 'bad' : 'good')} role="status">
          <span className="block">{tr('{0} on {1} + {2} in − {3} out', fmtINR(opening), shortDate(day), fmtINR(w.inflow), fmtINR(w.outflow))}</span>
          <strong className="block text-[18px]">{tr('{0} today', signedINR(w.value))}</strong>
          {below && <span className="block">{tr('Below zero, so it cannot be saved: a payment or money received is missing, or the figure is wrong.')}</span>}
        </div>
      )}
      <p className="m-0 text-[13px] leading-[19px] text-muted">{tr('Past payments are counted with the settings this account has now. Changing what moves an account later keeps its figure and starts this list again from that day.')}</p>
      {error && <p className={ui.msg('bad')} role="alert">{error}</p>}
      <div className="flex gap-2.5 [&>*]:flex-1">
        <button type="button" className={ui.btn()} disabled={busy || below} onClick={() => void save()}>{tr('Save')}</button>
        <button type="button" className={ui.btn('outline')} onClick={onDone}>{tr('Cancel')}</button>
      </div>
    </div>
  );
}
