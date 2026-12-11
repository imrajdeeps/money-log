import { useState } from 'react';
import type { SubmitEvent } from 'react';
import { useApp } from '../../data/context.tsx';
import { isWorkedOut, settingsOf } from '../../core/accounts.ts';
import { BILL_CATEGORY, allCards, freeBillCats, lastStatement, mainCard, namesCard } from '../../core/cards.ts';
import type { Card, CardKind, Cards } from '../../core/cards.ts';
import type { WorthItem } from '../../core/goals.ts';
import { longDate } from '../../core/format.ts';
import { catKey, isoDate, parseAmount } from '../../core/logic.ts';
import { ask } from '../../ui/confirm.tsx';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// Add a card, or change one (version 2.4). A credit card asks for its days and, once, for what is owed on it.

const NEW = 'new';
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

// 2.4.2: the categories ticked on its line in net worth, and those the card has already, that no other card has: the person chooses which pay
// the card. To start with, those it has and those that name it ("HDFC bill") are ticked; "Eating out" is not.
function billCatsOf(cards: Cards, card: Card | null, item: WorthItem | undefined, d: Pick<Draft, 'billCats' | 'name'>): { lineCats: string[]; cats: string[] } {
  const own = card?.y === 'c' ? card.cats : [];
  const fromLine = item ? settingsOf(item)?.cat ?? [] : [];
  const lineCats = freeBillCats(cards, card?.id ?? null, [...new Set([...own, ...fromLine])].filter((c) => catKey(c) !== catKey(BILL_CATEGORY)));
  return { lineCats, cats: d.billCats ?? lineCats.filter((c) => own.some((x) => catKey(x) === catKey(c)) || namesCard(c, d.name)) };
}

function BillCatsChoice({ all, chosen, onChange }: Readonly<{ all: readonly string[]; chosen: readonly string[]; onChange: (cats: string[]) => void }>) {
  const has = (c: string) => chosen.some((x) => catKey(x) === catKey(c));
  return (
    <fieldset className={ui.chipsBare}>
      <legend>{tr('Which of its categories are paying this card?')}</legend>
      {all.map((c) => <button key={c} type="button" className={ui.chipTick} aria-pressed={has(c)} onClick={() => onChange(has(c) ? chosen.filter((x) => catKey(x) !== catKey(c)) : [...chosen, c])}>{c}</button>)}
      <p className="m-0 w-full text-[13px] leading-[18px] text-muted">{tr('They were ticked on its line in net worth. One you tick counts as paying the card, not as spending. Credit card bill always does.')}</p>
    </fieldset>
  );
}

interface Draft { kind: CardKind; name: string; statement: string; due: string; owed: string; bill: string; billToday: boolean | null; logged: boolean | null; account: string; main: boolean; billCats: string[] | null } // billCats: null until the person picks

const start = (card: Card | null, account: string): Draft => ({
  kind: card?.y ?? 'c', name: card?.n ?? '', statement: card?.days.at(-1) ? String(card.days.at(-1)!.s) : '', due: card?.days.at(-1) ? String(card.days.at(-1)!.u) : '',
  owed: '', bill: '', billToday: null, logged: null, account: card ? card.acc ?? '' : account, main: false, billCats: null,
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
  // a bank kept by hand is not moved by payments, so once net worth is worked out only the set-up ones are offered
  const banks = worthOf(app.goals, 'a', 'liquid').filter((i) => !isWorkedOut(app.goals) || settingsOf(i) !== null || i.id === card?.acc);
  const [d, setD] = useState<Draft>(() => start(card, debts.length === 1 ? debts[0]!.id : ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>) => { setD((cur) => ({ ...cur, ...patch })); setError(''); };
  const credit = d.kind === 'c';
  const accounts = credit ? debts : banks;
  const mustChoose = credit && !card && debts.length > 1; // which of the lines in net worth is this card
  const mustHaveOne = credit && !card && debts.length === 1 && isWorkedOut(app.goals); // the line there is, or a new one: with none it would be there twice
  const acc = d.account === '' || d.account === NEW ? null : d.account;
  const item = debts.find((i) => i.id === acc);
  const { lineCats, cats } = billCatsOf(app.cards, card, item, d);
  const firstCredit = credit && mainCard(app.cards) === null;

  async function save(ev: SubmitEvent) {
    ev.preventDefault();
    if (busy) return;
    setBusy(true);
    try { await doSave(); } finally { setBusy(false); }
  }

  async function change(c: Card) {
    // a debit card moved to another bank: what it took until now stays where it was
    if (acc !== c.acc && isWorkedOut(app.goals)) {
      const problem = await app.confirmAccounts();
      if (problem) return setError(problem);
    }
    const r = await app.cardActions.edit(c.id, { name: d.name, statementDay: Number(d.statement), dueDay: Number(d.due), account: acc, ...(acc !== c.acc ? { cats, replaceCats: true } : {}) });
    if (!r.ok) return setError(r.error);
    if (credit && d.account === NEW) await app.cardActions.newItem(c.id);
    app.toast(tr('Card saved'));
    onDone(r.id);
  }

  // a device on 2.3 would put every card payment on one card: asked once, before the first one
  const allUpdated = async (): Promise<boolean> => !app.sync.email || allCards(app.cards).length > 0
    || ask(tr('Is Hisaab updated on all your devices? One on an older version puts every card payment on one card and shows other figures.'), tr('Yes, all updated'));

  async function add() {
    const gap = missing(d) ?? (mustChoose && d.account === '' ? tr('Choose its line in net worth.') : null);
    if (gap) return setError(gap);
    if (!(await allUpdated())) return;
    const figures = credit ? { owed: money(d.owed)!, bill: money(d.bill)! } : { owed: 0, bill: 0 };
    const r = await app.cardActions.add({
      name: d.name, kind: d.kind, statementDay: Number(d.statement), dueDay: Number(d.due), ...figures,
      billToday: d.billToday === true, logged: d.logged !== false, account: acc, cats, main: d.main,
    }, isWorkedOut(app.goals));
    if (!r.ok) return setError(r.error);
    app.toast(tr('Card added'));
    onDone(r.id);
  }
  const doSave = () => (card ? change(card) : add());

  return (
    <form onSubmit={(ev) => void save(ev)} noValidate className="flex flex-col gap-3.5 bg-card border border-line rounded-card p-4" aria-label={card ? tr('Change the card') : tr('Add a card')}>
      <h3 className="m-0 text-[18px] font-bold text-ink">{card ? tr('Change the card') : tr('Add a card')}</h3>
      {!card && <YesNo legend={tr('Kind')} value={credit} yes={tr('Credit')} no={tr('Debit')} onChange={(c) => set({ kind: c ? 'c' : 'd', account: c && debts.length === 1 ? debts[0]!.id : '' })} />}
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
      {(accounts.length > 0 || (card !== null && credit && isWorkedOut(app.goals))) && (
        <label className={ui.fieldBare}><span>{credit ? tr('Its line in net worth') : tr('The bank account it takes from')}</span>
          <select value={d.account} onChange={(e) => set({ account: e.target.value, billCats: null })}>
            {!mustHaveOne && <option value="">{mustChoose ? tr('Choose') : tr('None')}</option>}
            {credit && isWorkedOut(app.goals) && <option value={NEW}>{tr('A new one')}</option>}
            {mustChoose && !isWorkedOut(app.goals) && <option value={NEW}>{tr('None')}</option>}
            {accounts.map((i) => <option key={i.id} value={i.id}>{i.n}</option>)}
          </select>
        </label>
      )}
      {credit && lineCats.length > 0 && (!card || acc !== card.acc) && <BillCatsChoice all={lineCats} chosen={cats} onChange={(billCats) => set({ billCats })} />}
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
