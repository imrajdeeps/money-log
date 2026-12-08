import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useApp } from '../../data/context.tsx';
import { BILL_CATEGORY, fixesOf, isBillCategory, mainCard, removeBillCategory as removeBillCategoryIn, usableCards } from '../../core/cards.ts';
import { cardView as cardViewOf } from '../../core/cardView.ts';
import type { Card, CardFix } from '../../core/cards.ts';
import type { Bill, Ledger, LedgerRow, Over } from '../../core/cardLedger.ts';
import { daysBetween, dueRelative } from '../../core/blocks.ts';
import { longDate, ordinal, shortDate } from '../../core/format.ts';
import { catKey, fmtINR, isoDate, parseAmount, round2 } from '../../core/logic.ts';
import { ask } from '../../ui/confirm.tsx';
import { CategorySelect } from '../../ui/CategorySelect.tsx';
import { EditDialog } from '../payments/index.ts';
import type { Entry } from '../../core/logic.ts';
import { BillCheck } from './BillCheck.tsx';
import { CardForm } from './CardForm.tsx';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// One card's page (version 2.4): its bills, what is on the next one, its payments, and what can be done with it.

const H = 'm-0 text-[16px] leading-[22px] font-[650] text-ink';
const BOX = 'bg-card border border-line rounded-card';
const ROW = 'grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-center min-h-[58px] py-1.5';

function Row({ n, s, a, first }: Readonly<{ n: string; s: string; a: string; first: boolean }>) {
  return (
    <li className={ui.cx(ROW, !first && 'border-t border-line')}>
      <span className="flex flex-col min-w-0"><span className="text-[15px] font-semibold truncate">{n}</span><span className="text-[13px] leading-[18px] text-muted">{s}</span></span>
      <span className="text-[15px] font-bold tabular-nums">{a}</span>
    </li>
  );
}

const rowName = (c: Card, r: LedgerRow): string => {
  if (!r.opening) return r.label;
  return r.bill === c.op ? tr('The last bill, at the set-up') : tr('Owed before the set-up, since that bill');
};

function Rows({ card, rows, empty }: Readonly<{ card: Card; rows: readonly LedgerRow[]; empty: string }>) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) return <p className="m-0 text-[14px] text-muted">{empty}</p>;
  const shown = all ? rows : rows.slice(0, 12);
  return (
    <>
      <ul className={ui.cx(BOX, 'list-none m-0 px-4')}>
        {shown.map((r, i) => <Row key={r.id} first={i === 0} n={rowName(card, r)} s={shortDate(r.date)} a={r.kind === 'buy' ? fmtINR(r.amount) : `− ${fmtINR(r.amount)}`} />)}
      </ul>
      {rows.length > shown.length && <button type="button" className={ui.linkBtn} onClick={() => setAll(true)}>{tr('Show all {0}', rows.length)}</button>}
    </>
  );
}

const dueText = (b: Bill): string => {
  const days = daysBetween(isoDate(), b.due);
  if (days < 0) return tr('Overdue since {0}', shortDate(b.due));
  return days === 0 ? tr('Due today') : tr('Due {0}, {1}', shortDate(b.due), dueRelative(days));
};

function PaidByOther({ card, most, onDone }: Readonly<{ card: Card; most: number; onDone: () => void }>) {
  const app = useApp();
  const [text, setText] = useState(String(most));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); // a second tap must not lower what is owed twice
  const save = async () => { if (busy) return; setBusy(true); try { await doSave(); } finally { setBusy(false); } };
  const doSave = async () => {
    const amount = parseAmount(text);
    if (amount === null) return setError(tr('Enter an amount above zero, with at most two decimals.'));
    await app.cardActions.addFix({ card: card.id, day: isoDate(), amount, what: 'paid', entry: null });
    app.toast(tr('Saved'));
    onDone();
  };
  return (
    <div className="flex flex-col gap-2.5 bg-press rounded-card p-3.5">
      <label className={ui.fieldBare}><span>{tr('Paid by somebody else (₹)')}</span><input inputMode="decimal" value={text} onChange={(e) => { setText(e.target.value); setError(''); }} /></label>
      <p className="m-0 text-[13px] text-muted">{tr('It lowers what you owe. It is not your spending.')}</p>
      {error && <p className={ui.msg('bad')} role="alert">{error}</p>}
      <div className="flex gap-2.5 [&>*]:flex-1"><button type="button" className={ui.btn()} disabled={busy} onClick={() => void save()}>{tr('Save')}</button><button type="button" className={ui.btn('outline')} onClick={onDone}>{tr('Cancel')}</button></div>
    </div>
  );
}

function BillBox({ card, bill, onCheck }: Readonly<{ card: Card; bill: Bill; onCheck: () => void }>) {
  const navigate = useNavigate();
  const [other, setOther] = useState(false);
  return (
    <section className={ui.cx(BOX, 'p-4 flex flex-col gap-1.5')}>
      <span className="text-[13px] font-semibold text-muted">{tr('Bill of {0}, still to pay', shortDate(bill.statement))}</span>
      <span className="text-[32px] leading-[38px] font-extrabold tabular-nums">{fmtINR(bill.left)}</span>
      <span className={ui.cx('self-start text-[12px] font-[650] px-2 py-0.5 rounded-md', bill.overdue ? 'bg-bad-bg text-bad' : 'bg-warn-bg text-warn')}>{dueText(bill)}</span>
      {bill.left < bill.total && <span className="text-[13px] text-muted">{tr('of {0}', fmtINR(bill.total))}</span>}
      <button type="button" className={ui.btn('solid', 'none', 'mt-2 min-h-12 text-[16px] font-bold')} onClick={() => void navigate({ to: '/add', search: { category: BILL_CATEGORY, card: card.id, amount: String(bill.left) } })}>{tr('Pay the bill')}</button>
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" className={ui.btn('outline', 'none', 'min-h-11 px-2 text-[14px]')} onClick={() => setOther(true)}>{tr('Somebody else paid it')}</button>
        <button type="button" className={ui.btn('outline', 'none', 'min-h-11 px-2 text-[14px]')} onClick={onCheck}>{tr('The bank says something else')}</button>
      </div>
      {other && <PaidByOther card={card} most={bill.left} onDone={() => setOther(false)} />}
    </section>
  );
}

// A bill payment of more than was owed: what it was.
function OverBox({ card, over }: Readonly<{ card: Card; over: Over }>) {
  const app = useApp();
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false); // a second tap must not log the purchases twice
  // the purchases never logged, as one expense on the card that day: then the payment only pays the bill
  const give = async () => { if (busy) return; setBusy(true); try { await doGive(); } finally { setBusy(false); } };
  const doGive = async () => {
    if (!category || isBillCategory(app.cards, category)) return;
    await app.addEntry({ amount: over.over, category, method: 'Card', note: tr('{0}: on the bill, not logged', card.n), date: over.date }, undefined, { card: card.id });
    app.toast(tr('Saved {0} · {1}', fmtINR(over.over), category));
  };
  const set = (ahead: 0 | 1) => { void app.cardActions.setLinks([{ id: over.id, patch: { ahead } }]); };
  return (
    <section className={ui.cx(BOX, 'p-4 flex flex-col gap-2')}>
      <span className="text-[15px] font-[650]">{tr('{0} paid on {1}, {2} was owed', fmtINR(over.amount), shortDate(over.date), fmtINR(over.owed))}</span>
      <span className="text-[14px] leading-5 text-muted">{over.ahead ? tr('{0} was paid ahead: it is not spending, and waits on the card for the next purchases.', fmtINR(over.over)) : tr('{0} counts as spending: a purchase that was never logged.', fmtINR(over.over))}</span>
      <fieldset className={ui.chipsBare}>
        <legend>{tr('What was it?')}</legend>
        <button type="button" className={ui.chip} aria-pressed={!over.ahead} onClick={() => set(0)}>{tr('Purchases I did not log')}</button>
        <button type="button" className={ui.chip} aria-pressed={over.ahead} onClick={() => set(1)}>{tr('I paid ahead')}</button>
      </fieldset>
      {!over.ahead && (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2.5 items-end">
          <label className={ui.fieldBare} htmlFor={`over-${over.id}`}><span>{tr('Give it a category (optional)')}</span><CategorySelect id={`over-${over.id}`} value={category} onChange={setCategory} /></label>
          <button type="button" className={ui.btn('outline', 'none', 'min-h-12 px-4')} disabled={busy || !category || isBillCategory(app.cards, category)} onClick={() => void give()}>{tr('Save')}</button>
        </div>
      )}
    </section>
  );
}

const fixName = (f: CardFix): string => {
  if (f.w === 'paid') return tr('Paid by somebody else');
  if (f.w === 'fee') return tr('A fee or interest');
  return f.w === 'refund' ? tr('A refund or cashback') : tr('A payment I did not log');
};

function Corrections({ card }: Readonly<{ card: Card }>) {
  const app = useApp();
  const [editing, setEditing] = useState<Entry | null>(null);
  // one whose payment was deleted or changed elsewhere says what the payment says now
  const list = fixesOf(app.cards, card.id).filter((f) => f.e === null || app.entries.some((e) => e.id === f.e));
  if (list.length === 0) return null;
  const takeOff = async (f: CardFix) => {
    if (!(await ask(f.e ? tr('Take this off? The payment it added is deleted.') : tr('Take this off?'), tr('Take it off')))) return;
    if (f.e) await app.removeEntry(f.e);
    await app.cardActions.removeFix(f.id);
  };
  return (
    <section className="flex flex-col gap-2">
      <h3 className={H}>{tr('Corrections')}</h3>
      <ul className={ui.cx(BOX, 'list-none m-0 px-4')}>
        {list.map((f, i) => (
          <li key={f.id} className={ui.cx(ROW, i > 0 && 'border-t border-line')}>
            <span className="flex flex-col min-w-0"><span className="text-[15px] font-semibold">{fixName(f)}</span><span className="text-[13px] text-muted">{shortDate(f.d)} · {fmtINR(app.entries.find((e) => e.id === f.e)?.amount ?? f.a)}</span></span>
            <span className="flex">
            {f.e && <button type="button" className="min-h-11 px-2 border-0 bg-transparent text-brand text-[14px] font-[650] cursor-pointer [font-family:inherit]" onClick={() => setEditing(app.entries.find((e) => e.id === f.e) ?? null)}>{tr('Change')}</button>}
            <button type="button" className="min-h-11 px-2 border-0 bg-transparent text-bad text-[14px] font-[650] cursor-pointer [font-family:inherit]" onClick={() => void takeOff(f)}>{tr('Take it off')}</button>
            </span>
          </li>
        ))}
      </ul>
      {editing && <EditDialog key={editing.id} entry={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

const owedText = (n: number): string => (n < 0 ? `− ${fmtINR(-n)}` : fmtINR(n));

function changeText(n: number, sum: number, before: number, after: number): string {
  const owed = tr('What you owe on the card goes from {0} to {1}.', owedText(before), owedText(after));
  if (n === 0) return before === after ? tr('No payment changes.') : owed;
  if (n === 1) return `${tr('1 payment ({0}) counts as spending again.', fmtINR(sum))} ${owed}`;
  return `${tr('{0} payments ({1}) count as spending again.', n, fmtINR(sum))} ${owed}`;
}

// 2.4.2: the categories this card's bill is logged under. The built-in one always is; any other can be taken off (they came along from its line
// in net worth, where any category could be ticked, and an everyday one like Eating out then counted as paying the card).
function BillCategories({ card }: Readonly<{ card: Card }>) {
  const app = useApp();
  const paid = (cat: string): { n: number; sum: number } => {
    const ids = [...app.cardView.billTo].filter(([, c]) => c.id === card.id).map(([id]) => id);
    const list = app.entries.filter((e) => ids.includes(e.id) && catKey(e.category) === catKey(cat));
    return { n: list.length, sum: round2(list.reduce((s, e) => s + e.amount, 0)) };
  };
  // what the card would owe without it, worked out the same way as now (a payment that said Card and named none becomes a purchase on it)
  const owedWithout = (cat: string): number => {
    const seen = new Set(app.entries.map((e) => e.id));
    const entries = [...app.entries, ...app.groupEntries.filter((e) => !seen.has(e.id))];
    const v = cardViewOf({ cards: removeBillCategoryIn(app.cards, card.id, cat, new Date().toISOString()), links: app.cardLinks, entries, me: app.me, today: isoDate() });
    return v.ledgers.get(card.id)?.owed ?? 0;
  };
  const remove = async (cat: string) => {
    const p = paid(cat);
    const what = changeText(p.n, p.sum, app.cardView.ledgers.get(card.id)?.owed ?? 0, owedWithout(cat));
    if (!(await ask(tr('Stop counting {0} as the {1} bill? {2}', cat, card.n, what), tr('Stop counting it'), 'go'))) return;
    await app.cardActions.removeBillCategory(card.id, cat);
    app.toast(tr('{0} is spending again', cat));
  };
  return (
    <section className="flex flex-col gap-2" aria-label={tr('Its bill is logged as')}>
      <h3 className={H}>{tr('Its bill is logged as')}</h3>
      <ul className={ui.cx(BOX, 'list-none m-0 px-4')}>
        <li className={ROW}><span className="flex flex-col"><span className="text-[15px] font-semibold">{BILL_CATEGORY}</span><span className="text-[13px] text-muted">{tr('Always: moved money, not spending')}</span></span></li>
        {card.cats.map((c) => (
          <li key={c} className={ui.cx(ROW, 'border-t border-line')}>
            <span className="flex flex-col min-w-0"><span className="text-[15px] font-semibold truncate">{c}</span><span className="text-[13px] text-muted">{tr('Counts as paying this card, not as spending')}</span></span>
            <button type="button" className={ui.cx(ui.linkBtn, 'min-h-11 text-[14px] font-[650]')} onClick={() => void remove(c)}>{tr('Not a bill')}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CardTools({ card, ledger, onEdit }: Readonly<{ card: Card; ledger: Ledger | undefined; onEdit: () => void }>) {
  const app = useApp();
  const isMain = mainCard(app.cards)?.id === card.id;
  const named = Object.values(app.cardLinks).some((l) => l.card === card.id || l.to_card === card.id);
  const empty = !named && (ledger?.rows.every((r) => r.opening) ?? true); // nothing was ever paid with it
  const remove = async () => {
    if (await ask(tr('Remove {0}? Nothing was paid with it.', card.n), tr('Remove'))) await app.cardActions.remove(card.id);
  };
  return (
    <div className="flex flex-col gap-2.5">
      <button type="button" className={ui.btn('outline')} onClick={onEdit}>{tr('Change the card')}</button>
      {card.y === 'c' && !isMain && card.off === null && <button type="button" className={ui.btn('outline')} onClick={() => void app.cardActions.makeMain(card.id).then(() => app.toast(tr('{0} is the main card from tomorrow', card.n)))}>{tr('Make it the main card')}</button>}
      <button type="button" className={ui.btn('ghost')} onClick={() => void app.cardActions.setOff(card.id, card.off === null)}>{card.off === null ? tr('Stop using it') : tr('Use it again')}</button>
      {empty && usableCards(app.cards).length > 0 && <button type="button" className={ui.btn('ghost')} onClick={() => void remove()}>{tr('Remove it')}</button>}
    </div>
  );
}

function CreditBody({ card, ledger }: Readonly<{ card: Card; ledger: Ledger }>) {
  const [check, setCheck] = useState<string | null>(null);
  const last = [...ledger.bills].at(-1)?.statement;
  const next = ledger.rows.filter((r) => r.kind === 'buy' && r.bill !== null && r.bill >= ledger.next.statement);
  return (
    <>
      {check && <BillCheck key={check} card={card} statement={check} onDone={() => setCheck(null)} />}
      {ledger.bills.map((b) => <BillBox key={b.statement} card={card} bill={b} onCheck={() => setCheck(b.statement)} />)}
      {ledger.bills.length === 0 && <section className={ui.cx(BOX, 'p-4 text-[15px]')}>{tr('No bill to pay.')} <span className="text-muted">{tr('The next statement is on {0}, due {1}.', longDate(ledger.next.statement), shortDate(ledger.next.due))}</span></section>}
      <ul className={ui.cx(BOX, 'list-none m-0 px-4')}>
        <Row first n={tr('On the next bill')} s={tr('Statement of {0}, due {1}', shortDate(ledger.next.statement), shortDate(ledger.next.due))} a={fmtINR(ledger.next.left)} />
        <Row first={false} n={tr('Owed now')} s={ledger.credit > 0 ? tr('{0} is on it for the next purchases', fmtINR(ledger.credit)) : tr('All of it together')} a={ledger.owed < 0 ? `− ${fmtINR(-ledger.owed)}` : fmtINR(ledger.owed)} />
      </ul>
      {!last && !check && ledger.rows.some((r) => r.bill !== null && r.bill < isoDate()) && <button type="button" className={ui.linkBtn} onClick={() => setCheck(lastClosed(card, ledger))}>{tr('The last statement says something else')}</button>}
      {ledger.overs.map((o) => <OverBox key={o.id} card={card} over={o} />)}
      <section className="flex flex-col gap-2"><h3 className={H}>{tr('On the next bill')}</h3><Rows card={card} rows={next} empty={tr('Nothing yet.')} /></section>
      <section className="flex flex-col gap-2"><h3 className={H}>{tr('On the bills before')}</h3><Rows card={card} rows={ledger.rows.filter((r) => r.kind === 'buy' && !next.includes(r))} empty={tr('Nothing yet.')} /></section>
      <section className="flex flex-col gap-2"><h3 className={H}>{tr('Payments and money back')}</h3><Rows card={card} rows={ledger.rows.filter((r) => r.kind !== 'buy')} empty={tr('No payment yet.')} /></section>
      <Corrections card={card} />
    </>
  );
}

const lastClosed = (card: Card, ledger: Ledger): string =>
  ledger.rows.map((r) => r.bill ?? '').filter((s) => s !== '' && s < isoDate()).sort((a, b) => b.localeCompare(a))[0] ?? card.op;

export function CardPage({ card }: Readonly<{ card: Card }>) {
  const app = useApp();
  const [editing, setEditing] = useState(false);
  const ledger = app.cardView.ledgers.get(card.id);
  const days = card.days.at(-1);
  const bank = card.y === 'd' && card.acc ? app.goals[card.acc] : undefined;
  const about = [
    mainCard(app.cards)?.id === card.id ? tr('Main card') : '', card.off ? tr('No longer used') : '',
    days ? tr('statement on the {0}, due on the {1}', ordinal(days.s), ordinal(days.u)) : '', bank?.k === 'w' ? tr('takes from {0}', bank.n) : '',
  ].filter(Boolean).join(' · ');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5"><h3 className="m-0 text-[20px] font-bold text-ink">{card.n}</h3><span className="text-[14px] text-muted">{about || (card.y === 'c' ? tr('Credit card') : tr('Debit card'))}</span></div>
      {editing && <CardForm card={card} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />}
      {ledger && <CreditBody card={card} ledger={ledger} />}
      {card.y === 'c' && <BillCategories card={card} />}
      {!editing && <CardTools card={card} ledger={ledger} onEdit={() => setEditing(true)} />}
    </div>
  );
}
