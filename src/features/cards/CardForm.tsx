import { useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../../data/context.tsx';
import { isWorkedOut, settingsOf } from '../../core/accounts.ts';
import { allCards, lastStatement, mainCard } from '../../core/cards.ts';
import type { Card, CardKind } from '../../core/cards.ts';
import type { WorthItem } from '../../core/goals.ts';
import { longDate } from '../../core/format.ts';
import { isoDate, parseAmount } from '../../core/logic.ts';
import { ask } from '../../ui/confirm.tsx';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// Add a card, or change one (version 2.4). A credit card asks for its days and, once, for what is owed on it.

const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));
const money = (text: string): number | null => (/^0*(\.0*)?$/.test(text.trim()) ? 0 : parseAmount(text));

const worthOf = (goals: Readonly<Record<string, unknown>>, side: 'a' | 'd', cls: string): WorthItem[] =>
  (Object.values(goals) as WorthItem[]).filter((i) => i.k === 'w' && !i.x && i.s === side && i.c === cls).sort((a, b) => a.n.localeCompare(b.n));

function DaySelect({ label, value, onChange }: Readonly<{ label: string; value: string; onChange: (v: string) => void }>) {
  return (
    <label className={ui.fieldBare}><span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}><option value="">{tr('Choose')}</option>{DAYS.map((d) => <option key={d} value={d}>{d}</option>)}</select>
    </label>
  );
}

function YesNo({ legend, value, yes, no, onChange }: Readonly<{ legend: string; value: boolean | null; yes: string; no: string; onChange: (v: boolean) => void }>) {
  return (
    <fieldset className={ui.chipsBare}>
      <legend>{legend}</legend>
      <button type="button" className={ui.chip} aria-pressed={value === true} onClick={() => onChange(true)}>{yes}</button>
      <button type="button" className={ui.chip} aria-pressed={value === false} onClick={() => onChange(false)}>{no}</button>
    </fieldset>
  );
}

interface Draft { kind: CardKind; name: string; statement: string; due: string; owed: string; bill: string; billToday: boolean | null; logged: boolean | null; account: string; main: boolean }

const start = (card: Card | null, account: string): Draft => ({
  kind: card?.y ?? 'c', name: card?.n ?? '', statement: card?.days.at(-1) ? String(card.days.at(-1)!.s) : '', due: card?.days.at(-1) ? String(card.days.at(-1)!.u) : '',
  owed: '', bill: '', billToday: null, logged: null, account: card ? card.acc ?? '' : account, main: false,
});

const onStatementDay = (d: Draft): boolean => d.kind === 'c' && d.statement !== '' && lastStatement(Number(d.statement), isoDate()).today;

// What is still missing in a new card.
function missing(d: Draft): string | null {
  if (d.kind === 'd') return null;
  if (d.statement === '' || d.due === '') return tr('Choose the statement day and the due day.');
  const owed = money(d.owed);
  const bill = money(d.bill);
  if (d.owed.trim() === '' || d.bill.trim() === '' || owed === null || bill === null) return tr('Enter what you owe, and the bill still to pay. Use 0 if there is none.');
  if (bill > 0 && onStatementDay(d) && d.billToday === null) return tr('Say which statement the bill is of.');
  return owed > 0 && d.logged === null ? tr('Say whether you logged those purchases here.') : null;
}

export function CardForm({ card, onDone, onCancel }: Readonly<{ card: Card | null; onDone: (id: string) => void; onCancel: () => void }>) {
  const app = useApp();
  const taken = new Set(allCards(app.cards).filter((c) => c.id !== card?.id && c.y === 'c').map((c) => c.acc));
  const debts = worthOf(app.goals, 'd', 'card').filter((i) => !taken.has(i.id));
  const banks = worthOf(app.goals, 'a', 'liquid');
  const [d, setD] = useState<Draft>(() => start(card, ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>) => { setD((cur) => ({ ...cur, ...patch })); setError(''); };
  const credit = d.kind === 'c';
  const accounts = credit ? debts : banks;
  const firstCredit = credit && mainCard(app.cards) === null;

  async function save(ev: FormEvent) {
    ev.preventDefault();
    if (busy) return;
    setBusy(true);
    try { await doSave(); } finally { setBusy(false); }
  }

  async function doSave() {
    if (card) {
      // a debit card moved to another bank: what it took until now stays where it was
      if ((d.account || null) !== card.acc && isWorkedOut(app.goals)) await app.confirmAccounts();
      const r = await app.cardActions.edit(card.id, { name: d.name, statementDay: Number(d.statement), dueDay: Number(d.due), account: d.account || null });
      if (!r.ok) return setError(r.error);
      app.toast(tr('Card saved'));
      return onDone(r.id);
    }
    const gap = missing(d);
    if (gap) return setError(gap);
    // a device on 2.3 would put every card payment on one card: asked once, before the first one
    if (app.sync.email && allCards(app.cards).length === 0 && !(await ask(tr('Is Hisaab updated on all your devices? One on an older version puts every card payment on one card and shows other figures.'), tr('Yes, all updated')))) return;
    const owed = credit ? money(d.owed)! : 0;
    // what moves the linked item today: the categories its bill was logged under keep working
    const item = debts.find((i) => i.id === d.account);
    const r = await app.cardActions.add({
      name: d.name, kind: d.kind, statementDay: Number(d.statement), dueDay: Number(d.due), owed, bill: credit ? money(d.bill)! : 0,
      billToday: d.billToday === true, logged: d.logged !== false, account: d.account || null, cats: item ? settingsOf(item)?.cat ?? [] : [], main: d.main,
    }, isWorkedOut(app.goals));
    if (!r.ok) return setError(r.error);
    app.toast(tr('Card added'));
    onDone(r.id);
  }

  return (
    <form onSubmit={(ev) => void save(ev)} noValidate className="flex flex-col gap-3.5 bg-card border border-line rounded-card p-4" aria-label={card ? tr('Change the card') : tr('Add a card')}>
      <h3 className="m-0 text-[18px] font-bold text-ink">{card ? tr('Change the card') : tr('Add a card')}</h3>
      {!card && <YesNo legend={tr('Kind')} value={credit} yes={tr('Credit')} no={tr('Debit')} onChange={(c) => set({ kind: c ? 'c' : 'd', account: '' })} />}
      <label className={ui.fieldBare}><span>{tr('Name')}</span><input value={d.name} maxLength={40} placeholder={credit ? 'HDFC card' : 'SBI debit'} onChange={(e) => set({ name: e.target.value })} /></label>
      <p className="m-0 -mt-2 text-[13px] text-muted">{tr('Yours only: in a group the others see Card. No card number is asked.')}</p>
      {credit && (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            <DaySelect label={tr('Statement day')} value={d.statement} onChange={(v) => set({ statement: v, billToday: null })} />
            <DaySelect label={tr('Due day')} value={d.due} onChange={(v) => set({ due: v })} />
          </div>
          <p className="m-0 -mt-2 text-[13px] text-muted">{card ? tr('New days count from the statement after the next one.') : tr('A day from 29 to 31 is the last day of a shorter month.')}</p>
        </>
      )}
      {credit && !card && (
        <>
          <label className={ui.fieldBare}><span>{tr('Owed on it today (₹)')}</span><input inputMode="decimal" value={d.owed} placeholder="0" onChange={(e) => set({ owed: e.target.value })} /></label>
          <label className={ui.fieldBare}><span>{tr('Of that, the last bill still to pay (₹)')}</span><input inputMode="decimal" value={d.bill} placeholder="0" onChange={(e) => set({ bill: e.target.value })} /></label>
          {onStatementDay(d) && <YesNo legend={tr('Which statement is that bill of?')} value={d.billToday} yes={tr('Today, {0}', longDate(isoDate()))} no={longDate(lastStatement(Number(d.statement), isoDate()).before)} onChange={(v) => set({ billToday: v })} />}
          <YesNo legend={tr('Did you log the purchases in it here?')} value={d.logged} yes={tr('Yes')} no={tr('No')} onChange={(v) => set({ logged: v })} />
          <p className="m-0 -mt-2 text-[13px] leading-[18px] text-muted">{tr('Yes: paying it is not counted as spending again. No: paying it counts as spending.')}</p>
        </>
      )}
      {accounts.length > 0 && (
        <label className={ui.fieldBare}><span>{credit ? tr('Its line in net worth') : tr('The bank account it takes from')}</span>
          <select value={d.account} onChange={(e) => set({ account: e.target.value })}>
            <option value="">{credit && !card && isWorkedOut(app.goals) ? tr('A new one') : tr('None')}</option>
            {accounts.map((i) => <option key={i.id} value={i.id}>{i.n}</option>)}
          </select>
        </label>
      )}
      {credit && !card && !firstCredit && (
        <label className={ui.tickRow}><input type="checkbox" checked={d.main} onChange={(e) => set({ main: e.target.checked })} /><span><b>{tr('Main card')}</b><small>{tr('A card payment that names no card goes here.')}</small></span></label>
      )}
      {error && <p className={ui.msg('bad')} role="alert">{error}</p>}
      <div className="flex gap-2.5 [&>*]:flex-1">
        <button type="submit" className={ui.btn()} disabled={busy}>{tr('Save')}</button>
        <button type="button" className={ui.btn('outline')} onClick={onCancel}>{tr('Cancel')}</button>
      </div>
    </form>
  );
}
