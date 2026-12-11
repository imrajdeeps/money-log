import { Icon } from '../../ui/Icon.tsx';
import { ask } from '../../ui/confirm.tsx';
import { useMemo, useState } from 'react';
import type { SubmitEvent } from 'react';
import { useApp } from '../../data/context.tsx';
import { EditDialog, ExpenseDialog, dayProblem, latestDay } from '../payments/index.ts';
import { shortDate } from '../../core/format.ts';
import { activeMembers, fromPaise, groupBalances, ledger, memberName, simplifyDebts } from '../../core/groups.ts';
import { myWhy, pairwiseDebts } from '../../core/repayments.ts';
import type { PairDebt } from '../../core/repayments.ts';
import { pairLine, paymentsText, whyLines } from './repaymentText.ts';
import type { Debt, Group, Member, Settlement } from '../../core/groups.ts';
import { coupleLine } from '../../core/couple.ts';
import { expenseEffect } from '../../core/groupHistory.ts';
import { kindLabel } from '../../core/groupKinds.ts';
import { fmtINR, isoDate, parseAmount } from '../../core/logic.ts';
import type { Entry } from '../../core/logic.ts';
import { ActivityBanner } from './ActivityBanner.tsx';
import { DebtRow } from './DebtRow.tsx';
import { RepeatsCard } from './RepeatsCard.tsx';
import { TripSummary } from './TripSummary.tsx';
import { FamilyMonth } from './FamilyMonth.tsx';
import { tripDatesLabel } from '../../core/groupSummary.ts';
import { personLetters } from '../../core/profile.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';
import { byCodeUnit } from '../../core/textOrder.ts';

// The line under an expense in the history: who paid; for a month a repeat logged (2.2), "Every month · logged by Aarav · you paid ₹18,000".
function expenseLine(e: Entry, me: string, nameOf: (uid: string) => string): string {
  const who = (uid: string | null) => (uid === me ? tr('you') : nameOf(uid ?? ''));
  if (!e.repeat_id) return tr('{0} paid {1}', nameOf(e.paid_by ?? ''), fmtINR(e.amount));
  const paid = tr('{0} paid {1}', who(e.paid_by), fmtINR(e.amount));
  return e.owner_id === e.paid_by ? tr('Every month · {0}', paid) : tr('Every month · logged by {0} · {1}', who(e.owner_id), paid);
}

// Where someone else stands in the group, and where you stand.
function owes(paise: number): string {
  if (paise === 0) return tr('All settled');
  return paise > 0 ? tr('is owed {0}', fmtINR(fromPaise(paise))) : tr('owes {0}', fmtINR(fromPaise(-paise)));
}
function mine(b: number): string {
  if (b === 0) return tr('Settled');
  return b > 0 ? tr('You are owed {0}', fmtINR(fromPaise(b))) : tr('You owe {0}', fmtINR(fromPaise(-b)));
}

// The couple's sentence and an expense's figure: green where you are owed, red where you owe.
const PARTNER_INK = { owed: 'text-good', late: 'text-bad', muted: 'text-muted' } as const;
const EFFECT_INK = { owed: 'text-good', owe: 'text-bad', none: '' } as const;

type LedgerItem = { kind: 'expense'; date: string; at: string; e: Entry } | { kind: 'settle'; date: string; at: string; s: Settlement };

// Who stands where in one group: a line for each person with their initials, or for a couple the one sentence between the two of you.
function BalancesCard({ people, former, bal, me, nameOf, partnerLine }: Readonly<{
  group: Group; people: Member[]; former: Member[]; bal: Record<string, number>; me: string; nameOf: (uid: string) => string; partnerLine: ReturnType<typeof coupleLine> | null;
}>) {
  if (partnerLine) {
    return <p className={ui.cx('m-0 bg-card border border-line rounded-card px-4 py-3.5 text-[16px] font-bold', PARTNER_INK[partnerLine.tone])}>{partnerLine.text}</p>;
  }
  const tints = ['bg-good-bg text-good', 'bg-warn-bg text-warn', 'bg-tint-blue text-tint-blue-ink', 'bg-press text-ink'];
  const rows = [...people.map((m) => ({ id: m.user_id, label: nameOf(m.user_id), name: m.display_name })), ...former.filter((m) => (bal[m.user_id] ?? 0) !== 0).map((m) => ({ id: m.user_id, label: tr('{0} (left)', m.display_name), name: m.display_name }))]
    .sort((a, b) => Number(a.id === me) - Number(b.id === me));
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-[16px] leading-[22px] font-[650] text-ink">{tr('Balances')}</h3>
      <ul className="list-none m-0 px-4 bg-card border border-line rounded-card">
        {rows.map((p, i) => {
          const b = bal[p.id] ?? 0;
          return (
            <li key={p.id} className={ui.cx('grid grid-cols-[40px_minmax(0,1fr)_auto] gap-3 items-center min-h-[62px]', i > 0 && 'border-t border-line')}>
              <span className={ui.cx('w-10 h-10 rounded-full flex items-center justify-center text-[14px] font-bold', p.id === me ? 'bg-[#104A30] text-[#C9E96A]' : tints[i % tints.length])} aria-hidden="true">{personLetters(p.name)}</span>
              <span className="text-[16px] font-semibold truncate">{p.label}</span>
              <span className={ui.cx('text-[15px] font-bold tabular-nums text-right', ui.signInk(b))}>{p.id === me ? mine(b) : owes(b)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}


// One line of the group's history, as on the design: the day, what it was and who paid, and on the right what it means for you.
function LedgerRow({ it, first, me, people, nameOf, onOpen }: Readonly<{ it: LedgerItem; first: boolean; me: string; people: { user_id: string }[]; nameOf: (uid: string) => string; onOpen: (e: Entry) => void }>) {
  const app = useApp();
  const ROW = ui.cx('w-full grid grid-cols-[52px_minmax(0,1fr)_auto] gap-2.5 items-center min-h-[66px] py-2 px-0 border-0 bg-transparent text-ink text-left [font-family:inherit] [line-height:inherit]', first ? '' : 'border-t border-line');
  const day = (d: string) => <span className="text-[12px] leading-[15px] font-semibold text-muted uppercase tracking-[0.04em]">{shortDate(d)}</span>;
  if (it.kind === 'settle') {
    const s = it.s;
    const canRemove = s.created_by === me && [s.from_user, s.to_user].every((u) => people.some((m) => m.user_id === u));
    return (
      <li className={ROW}>
        {day(s.settle_date)}
        <span className="flex flex-col min-w-0"><span className="text-[15px] font-semibold truncate">{tr('{0} paid {1}', nameOf(s.from_user), nameOf(s.to_user))}</span><span className="text-[13px] text-muted">{s.settle_date > isoDate() ? `${tr('Upcoming')} · ${tr('payment recorded')}` : tr('payment recorded')}</span></span>
        <span className="flex items-center gap-1">
          <span className="text-[15px] font-bold tabular-nums">{fmtINR(s.amount)}</span>
          {canRemove && <button type="button" className="w-9 h-9 border-0 bg-transparent text-muted flex items-center justify-center cursor-pointer" aria-label={tr('Remove this payment')} onClick={() => { void ask('Remove this recorded payment? The balances change back.', tr('Remove')).then((yes) => { if (yes) void app.removeSettlement(s.id); }); }}><Icon name="close" size={16} /></button>}
        </span>
      </li>
    );
  }
  const e = it.e;
  const effect = expenseEffect(e, me); // green where you are owed, red where you owe
  return (
    <li>
      <button type="button" className={ui.cx(ROW, 'cursor-pointer')} onClick={() => onOpen(e)}>
        {day(e.entry_date)}
        <span className="flex flex-col min-w-0"><span className="text-[15px] font-semibold truncate">{e.note ? e.note.split(' · ')[0] : e.category}</span><span className="text-[13px] text-muted truncate">{[e.entry_date > isoDate() ? tr('Upcoming') : '', expenseLine(e, me, nameOf)].filter(Boolean).join(' · ')}</span></span>
        <span className="flex flex-col items-end">
          <span className={ui.cx('text-[15px] font-bold tabular-nums', EFFECT_INK[effect.side])}>{effect.side === 'none' ? fmtINR(e.amount) : fmtINR(effect.amount)}</span>
          {effect.side !== 'none' && <span className={ui.cx('text-[12px] font-semibold', effect.side === 'owed' ? 'text-good' : 'text-bad')}>{effect.side === 'owed' ? tr('you are owed') : tr('you owe')}</span>}
        </span>
      </button>
    </li>
  );
}

// "To settle up" with the group's setting beside it (2.1): Simplified or Not simplified, and Change (the group's settings).
function SettleHeader({ simplify, onChange }: Readonly<{ simplify: boolean; onChange: () => void }>) {
  return (
    <div className="flex justify-between items-center gap-2">
      <h3 className="m-0 text-[16px] leading-[22px] font-[650] text-ink">{tr('To settle up')}</h3>
      <button type="button" className="min-h-11 flex items-center gap-1.5 border-0 bg-transparent p-0 text-brand text-[13px] font-[650] cursor-pointer [font-family:inherit]" onClick={onChange}>
        <span className={ui.cx('px-2 py-0.5 rounded-md', simplify ? 'bg-good-bg text-good' : 'bg-press text-ink')}>{simplify ? tr('Simplified') : tr('Not simplified')}</span>{tr('Change')}
      </button>
    </div>
  );
}

const subOf = (simplify: boolean, d: Debt): string | undefined => (simplify ? undefined : pairLine(d as PairDebt));

// The payments that settle the group, by its setting; simplified, your first payment says why it is that amount when simplifying
// changed what you pay or get.
function useSettleUp(group: Group, bal: Record<string, number>, me: string, nameOf: (uid: string) => string) {
  const app = useApp();
  const simple = useMemo(() => simplifyDebts(bal), [bal]);
  const pairs = useMemo(() => pairwiseDebts(group.id, app.groupEntries, app.settlements), [group.id, app.groupEntries, app.settlements]);
  if (!group.simplify) return { debts: pairs as Debt[], simple, pairs, whyRow: undefined, why: undefined };
  const w = myWhy(me, simple, pairs);
  const whyRow = w.changed ? simple.find((d) => d.from === me || d.to === me) : undefined;
  const why = whyRow ? [...whyLines(w, me, nameOf), tr('Everyone ends up even, in {0} instead of {1}.', paymentsText(simple.length), pairs.length)] : undefined;
  return { debts: simple, simple, pairs, whyRow, why };
}

// Under "To settle up" (2.1): what the group's setting does, and who can change it.
function settleFooter(simplify: boolean, simple: number, pairs: number): string {
  if (!simplify) return tr("Each of you pays back the person you owe; two people's debts to each other cancel out. An admin can turn on Simplify repayments for fewer payments.");
  const same = tr('The totals are the same either way; an admin can turn this off in Group settings.');
  return simple < pairs ? `${tr('{0} instead of {1}.', paymentsText(simple), pairs)} ${same}` : same;
}

export function GroupDetail({ group, onBack, onSettings, onAdd }: Readonly<{ group: Group; onBack: () => void; onSettings: () => void; onAdd: () => void }>) {
  const app = useApp();
  const me = app.me ?? '';
  const [editing, setEditing] = useState<Entry | null>(null);
  const [viewing, setViewing] = useState<Entry | null>(null);
  const [settle, setSettle] = useState<{ dir: 'paid' | 'received'; other: string; amount: string; date: string } | null>(null);
  const [settleError, setSettleError] = useState('');

  const people = useMemo(() => activeMembers(app.members, group.id), [app.members, group.id]);
  const former = app.members.filter((m) => m.group_id === group.id && m.left_at); // left, but may still be owed or owe
  const bal = useMemo(() => groupBalances(group.id, app.groupEntries, app.settlements), [group.id, app.groupEntries, app.settlements]);
  const nameOf = (uid: string) => (uid === me ? tr('You') : memberName(app.members, group.id, uid));
  const { debts, simple, pairs, whyRow, why } = useSettleUp(group, bal, me, nameOf);
  const partner = group.kind === 'couple' && people.length === 2 ? people.find((m) => m.user_id !== me) : undefined; // the other half of a couple
  const line = coupleLine(bal[me] ?? 0, partner?.display_name ?? '');
  const closed = group.closed_at !== null; // a closed trip: no new expenses, no new people
  const dates = group.kind === 'trip' ? tripDatesLabel(group.starts_on, group.ends_on) : null;

  const items = useMemo<LedgerItem[]>(() => [
    ...ledger(app.groupEntries, group.id).map((e): LedgerItem => ({ kind: 'expense', date: e.entry_date, at: e.created_at, e })),
    ...app.settlements.filter((s) => s.group_id === group.id && !s.deleted_at).map((s): LedgerItem => ({ kind: 'settle', date: s.settle_date, at: s.created_at, s })),
  ].sort((a, b) => byCodeUnit(b.date, a.date) || (a.at < b.at ? 1 : -1)), [app.groupEntries, app.settlements, group.id]);

  async function record(ev: SubmitEvent) {
    ev.preventDefault();
    if (!settle) return;
    const amt = parseAmount(settle.amount);
    if (amt === null) return setSettleError(tr('Amount must be a positive number with at most 2 decimals.'));
    if (!settle.other) return setSettleError(tr('Pick the other person.'));
    const badDay = dayProblem(settle.date, isoDate()); // up to a year ahead, like an expense (2.3.6)
    if (badDay) return setSettleError(badDay);
    await app.addSettlement({
      group_id: group.id,
      from_user: settle.dir === 'paid' ? me : settle.other,
      to_user: settle.dir === 'paid' ? settle.other : me,
      amount: amt,
      settle_date: settle.date,
    });
    app.toast(settle.date > isoDate() ? tr('Recorded {0} for {1}', fmtINR(amt), shortDate(settle.date)) : tr('Recorded {0}', fmtINR(amt)));
    setSettle(null);
    setSettleError('');
  }

  const startSettle = (d: { from: string; to: string; amount: number }) =>
    setSettle({ dir: d.from === me ? 'paid' : 'received', other: d.from === me ? d.to : d.from, amount: String(d.amount), date: isoDate() });

  const memberNames = [...people].sort((a, b) => Number(b.user_id === me) - Number(a.user_id === me)).map((m) => (m.user_id === me ? tr('You') : m.display_name));

  return (
    <section aria-label={tr('Group {0}', group.name)} className="flex flex-col gap-4 -mt-2">
      <div className="flex flex-col gap-0.5">
        <button type="button" className={ui.backLink} onClick={onBack}><Icon name="back" size={20} stroke={2} />{tr('Groups')}</button>
        <div className="flex justify-between items-center gap-3">
          <h2 className="m-0 flex items-center gap-2.5 text-[24px] leading-[30px] font-bold min-w-0"><span className="truncate">{group.name}</span><span className="px-2 py-0.5 rounded-md bg-press text-[12px] font-semibold leading-normal">{kindLabel(group.kind)}</span>{closed && <span className="px-2 py-0.5 rounded-md bg-press text-[12px] font-semibold leading-normal">{tr('Closed')}</span>}</h2>
          <button type="button" className={ui.icoBtn + ' rounded-xl border-control-line text-ink'} aria-label={tr('Group settings')} onClick={onSettings}><Icon name="settings" size={22} /></button>
        </div>
        <p className="m-0 text-[14px] text-muted">{dates ? `${dates} · ` : ''}{memberNames.length <= 4 ? memberNames.join(', ').replace(/, ([^,]*)$/, ` ${tr('and')} $1`) : ''}{memberNames.length <= 4 ? ' · ' : ''}{tr('{0} people', people.length)}{closed ? ` · ${tr('closed: it takes no new expenses')}` : ''}</p>
      </div>
      {!closed && <button type="button" className={ui.btn('solid', 'none', 'min-h-[52px] text-[16px] lg:max-w-[320px]')} onClick={onAdd}><Icon name="plus" size={20} stroke={2.2} />{tr('Add a shared expense')}</button>}

      <ActivityBanner group={group} />

      <div className="grid grid-cols-1 gap-4 items-start lg:grid-cols-2 lg:gap-x-7">
      <div className="flex flex-col gap-4">
      <RepeatsCard group={group} me={me} nameOf={nameOf} />
      <BalancesCard group={group} people={people} former={former} bal={bal} me={me} nameOf={nameOf} partnerLine={partner && group.kind === 'couple' ? line : null} />

      <section className="flex flex-col gap-2">
        <SettleHeader simplify={group.simplify} onChange={onSettings} />
        <div className="bg-card border border-line rounded-card px-4">
          {debts.length > 0 ? (
            <ul className="list-none m-0 p-0 [&>li+li]:border-t [&>li+li]:border-line">
              {debts.map((d) => <DebtRow key={`${d.from}>${d.to}`} debt={d} group={group.name} me={me} myName={people.find((m) => m.user_id === me)?.display_name ?? ''} nameOf={nameOf} onRecord={() => startSettle(d)}
                sub={subOf(group.simplify, d)} why={d === whyRow ? why : undefined} />)}
            </ul>
          ) : <p className="m-0 py-3.5 text-[14px] text-muted">{tr('Nobody owes anybody anything.')}</p>}
          {!settle && !debts.some((d) => d.from === me || d.to === me) && <button type="button" className={ui.btn('outline', 'none', 'min-h-11 px-4 text-[15px] mb-3.5')} onClick={() => setSettle({ dir: 'paid', other: people.find((m) => m.user_id !== me)?.user_id ?? '', amount: '', date: isoDate() })}>{tr('Record a payment')}</button>}
          {settle && (
            <form onSubmit={record} noValidate className="flex flex-col gap-3.5 border-t border-line py-3.5">
              <h3 className="m-0 text-[16px] font-[650] text-ink">{tr('Record a payment')}</h3>
              <p className="m-0 text-muted text-[13px]">{tr('Money never moves through this app: this only notes that it happened, outside it.')}</p>
              <div className={ui.segment(2)} role="radiogroup" aria-label={tr('Who paid')}>
                <button type="button" role="radio" className={ui.segBtn} aria-checked={settle.dir === 'paid'} onClick={() => setSettle({ ...settle, dir: 'paid' })}>{tr('I paid')}</button>
                <button type="button" role="radio" className={ui.segBtn} aria-checked={settle.dir === 'received'} onClick={() => setSettle({ ...settle, dir: 'received' })}>{tr('I received')}</button>
              </div>
              <label className={ui.fieldBare}>
                <span>{settle.dir === 'paid' ? tr('Paid to') : tr('Received from')}</span>
                <select value={settle.other} onChange={(e) => setSettle({ ...settle, other: e.target.value })}>
                  {people.filter((m) => m.user_id !== me).map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className={ui.fieldBare}><span>{tr('Amount')}</span><input inputMode="decimal" value={settle.amount} onChange={(e) => { setSettle({ ...settle, amount: e.target.value }); setSettleError(''); }} /></label>
                <label className={ui.fieldBare}><span>{tr('Date')}</span><input type="date" value={settle.date} max={latestDay(isoDate())} onChange={(e) => { setSettle({ ...settle, date: e.target.value }); setSettleError(''); }} /></label>
              </div>
              {settle.date > isoDate() && <p className={ui.hint.replace('mt-1.5', 'mt-0')} role="status">{tr('Upcoming: the balances count it from now on. Remove it if it does not happen.')}</p>}
              {settleError && <p className={ui.msg('bad')} role="alert">{settleError}</p>}
              <div className="flex gap-2.5 [&>*]:flex-1">
                <button type="submit" className={ui.btn()}>{tr('Save payment')}</button>
                <button type="button" className={ui.btn('outline')} onClick={() => { setSettle(null); setSettleError(''); }}>{tr('Cancel')}</button>
              </div>
            </form>
          )}
        </div>
        {debts.length > 0 && <p className="m-0 text-[13px] leading-[19px] text-muted">{settleFooter(group.simplify, simple.length, pairs.length)}</p>}
      </section>

      {group.kind === 'trip' && <TripSummary group={group} />}
      {group.kind === 'family' && <FamilyMonth group={group} />}

      </div>
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-[16px] leading-[22px] font-[650] text-ink">{tr('Expenses and payments')}</h3>
        {items.length === 0 ? <p className="m-0 text-muted">{tr('Nothing yet.')}</p> : (
          <ul className="list-none m-0 px-4 bg-card border border-line rounded-card">
            {items.map((it, i) => <LedgerRow key={it.kind === 'settle' ? it.s.id : it.e.id} it={it} first={i === 0} me={me} people={people} nameOf={nameOf} onOpen={(e) => (e.owner_id === me ? setEditing(e) : setViewing(e))} />)}
          </ul>
        )}
      </section>
      </div>

      {editing && <EditDialog key={editing.id} entry={editing} onClose={() => setEditing(null)} />}
      {viewing && <ExpenseDialog key={viewing.id} entry={viewing} group={group} onClose={() => setViewing(null)} />}
    </section>
  );
}
