import { useState } from 'react';
import { useApp } from '../../data/context.tsx';
import { nextStatement } from '../../core/cards.ts';
import type { Card, FixKind } from '../../core/cards.ts';
import { owedOn } from '../../core/cardLedger.ts';
import { longDate, shortDate } from '../../core/format.ts';
import { fmtINR, parseAmount, round2 } from '../../core/logic.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// "The bank says something else" (version 2.4): the total printed on the statement against what the app had at the end of that day.

type Answer = 'missed' | 'fee' | 'refund' | 'next';
const answerName = (a: Answer): string => {
  if (a === 'missed') return tr('A payment I did not log');
  if (a === 'fee') return tr('A fee or interest');
  return a === 'refund' ? tr('A refund or cashback') : tr('It is on the next bill');
};
const FIX_CATEGORY: Record<'missed' | 'fee', string> = { missed: 'Other', fee: 'Bills' };

// The purchases of a bill to pick from, to move them to the next one.
function PickMoved({ card, statement, picked, onPick }: Readonly<{ card: Card; statement: string; picked: readonly string[]; onPick: (ids: string[]) => void }>) {
  const { cardView } = useApp();
  const rows = (cardView.ledgers.get(card.id)?.rows ?? []).filter((r) => r.kind === 'buy' && !r.opening && r.bill === statement);
  if (rows.length === 0) return <p className="m-0 text-[14px] text-muted">{tr('No purchase is on this bill.')}</p>;
  return (
    <div className={ui.tickCard}>
      {rows.map((r) => (
        <label key={r.id} className={ui.tickRow}>
          <input type="checkbox" checked={picked.includes(r.id)} onChange={(e) => onPick(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))} />
          <span><b>{r.label}</b><small>{shortDate(r.date)} · {fmtINR(r.amount)}</small></span>
        </label>
      ))}
    </div>
  );
}

/** What answers fit a difference: more on the bank's bill, or less. */
const answersFor = (diff: number): Answer[] => (diff > 0 ? ['missed', 'fee'] : ['refund', 'next']);

export function BillCheck({ card, statement, onDone }: Readonly<{ card: Card; statement: string; onDone: () => void }>) {
  const app = useApp();
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [moved, setMoved] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const opening = statement === card.op;
  const had = opening ? card.b : owedOn(card, app.cardView.events.get(card.id) ?? [], statement);
  const told = text.trim() === '0' ? 0 : parseAmount(text);
  const diff = told === null ? 0 : round2(told - had);

  // One expense (or refund) on the statement day, named on the card, and a line under Corrections.
  async function addOne(what: FixKind, amount: number) {
    const refund = what === 'refund';
    const category = refund ? 'Refund' : FIX_CATEGORY[what as 'missed' | 'fee'];
    const id = await app.addEntry({ amount, category, method: 'Card', note: refund ? tr('{0}: refund on the bill', card.n) : tr('{0}: on the bill, not logged', card.n), date: statement, kind: refund ? 'in' : 'out' }, undefined, { card: card.id, bill: statement });
    await app.cardActions.addFix({ card: card.id, day: statement, amount, what, entry: id });
  }

  async function doSave() {
    if (told === null) return setError(tr('Enter an amount, with at most two decimals.'));
    if (diff === 0) return onDone();
    if (opening) { await app.cardActions.setOpening(card.id, told); app.toast(tr('The bill is {0} now', fmtINR(told))); return onDone(); }
    if (!answer || !answersFor(diff).includes(answer)) return setError(tr('Say what it was.'));
    if (answer === 'next') {
      if (moved.length === 0) return setError(tr('Pick the payments that are on the next bill.'));
      await app.cardActions.setLinks(moved.map((id) => ({ id, patch: { bill: nextStatement(card, statement) } })));
    } else await addOne(answer, Math.abs(diff));
    app.toast(tr('Saved'));
    onDone();
  }
  const save = async () => { if (busy) return; setBusy(true); try { await doSave(); } finally { setBusy(false); } };

  return (
    <section className="flex flex-col gap-3 bg-card border border-line rounded-card p-4" aria-label={tr('The bank says something else')}>
      <h3 className="m-0 text-[18px] font-bold text-ink">{tr('The bank says something else')}</h3>
      <label className={ui.fieldBare}><span>{opening ? tr('The bill of {0} (₹)', longDate(statement)) : tr('The total printed on the statement of {0} (₹)', longDate(statement))}</span><input inputMode="decimal" value={text} placeholder="0" onChange={(e) => { setText(e.target.value); setError(''); }} /></label>
      <p className="m-0 text-[14px] leading-5">{opening ? tr('In the app: {0}.', fmtINR(had)) : tr('In the app: {0}, everything owed at the end of that day, before later payments.', fmtINR(had))}</p>
      {told !== null && diff !== 0 && <p className={ui.msg(diff > 0 ? 'bad' : undefined)} role="status">{diff > 0 ? tr('The bank has {0} more.', fmtINR(diff)) : tr('The bank has {0} less.', fmtINR(-diff))} {opening ? tr('What you owed at the set-up changes by that. Nothing is added to your spending.') : ''}</p>}
      {told !== null && diff === 0 && <p className={ui.msg('good')} role="status">{tr('It is the same.')}</p>}
      {told !== null && diff !== 0 && !opening && (
        <fieldset className={ui.chipsBare}>
          <legend>{tr('What was it?')}</legend>
          {answersFor(diff).map((a) => <button key={a} type="button" className={ui.chip} aria-pressed={answer === a} onClick={() => { setAnswer(a); setError(''); }}>{answerName(a)}</button>)}
        </fieldset>
      )}
      {answer === 'next' && diff < 0 && !opening && <PickMoved card={card} statement={statement} picked={moved} onPick={setMoved} />}
      {(answer === 'missed' || answer === 'fee') && diff > 0 && !opening && <p className="m-0 text-[13px] leading-[18px] text-muted">{tr('One expense of {0} is added on {1}. If you log the forgotten purchase later, take this one off under Corrections.', fmtINR(diff), shortDate(statement))}</p>}
      {error && <p className={ui.msg('bad')} role="alert">{error}</p>}
      <div className="flex gap-2.5 [&>*]:flex-1">
        <button type="button" className={ui.btn()} disabled={busy} onClick={() => void save()}>{diff === 0 && told !== null ? tr('Close') : tr('Save')}</button>
        <button type="button" className={ui.btn('outline')} onClick={onDone}>{tr('Cancel')}</button>
      </div>
    </section>
  );
}
