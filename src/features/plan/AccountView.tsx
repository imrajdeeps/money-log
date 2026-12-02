import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useApp } from '../../data/context.tsx';
import { aheadText, canStartFrom, dayAfter, recordedAhead, NO_SETTINGS, settingsOf } from '../../core/accounts.ts';
import type { AccountSettings, Worked } from '../../core/accounts.ts';
import { worthLocked } from '../../core/features.ts';
import { shortDate } from '../../core/format.ts';
import type { WorthItem } from '../../core/goals.ts';
import { fmtINR, parseAmount } from '../../core/logic.ts';
import { classLabel } from '../../core/worth.ts';
import { PageDialog } from '../../ui/PageDialog.tsx';
import { AccountSettingsForm } from './AccountSettingsForm.tsx';
import { StartForm } from './StartForm.tsx';
import { flowLine, movedBy, signed } from './accountText.ts';
import type { WorthView } from './useWorth.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// An account's page (version 2.3, from the design): what it holds now and how that was worked out, the payments since its figure was
// confirmed, what moves it (Change), and Confirm today's balance. Also where an item kept by hand is set up to be worked out. 2.4.1: a page
// of its own over the app (it opened above the list, out of sight), and for cash and bank the day its payments are counted from.

const H = 'm-0 text-[16px] leading-[22px] font-[650] text-ink';
const LINK = 'min-h-11 border-0 bg-transparent text-brand text-[14px] font-[650] cursor-pointer [font-family:inherit]';

/** A payment's effect on net worth: what an asset gains, or what a card's debt loses. */
const effectOf = (item: WorthItem, amount: number): number => (item.s === 'd' ? -amount : amount);

// "+ ₹1,40,000 in − ₹35,000 out" for an account you own; "₹12,000 spent, ₹10,000 paid off" for a card.
function InOut({ item, inflow, outflow, interest }: Readonly<{ item: WorthItem; inflow: number; outflow: number; interest: number }>) {
  if (item.s === 'd') return <span className="text-[14px] font-semibold"><span className="text-bad">{tr('{0} spent', fmtINR(inflow))}</span> · <span className="text-good">{tr('{0} paid off', fmtINR(outflow))}</span></span>;
  return <span className="text-[14px] font-semibold"><span className="text-good">{tr('+ {0} in', fmtINR(inflow))}</span> <span className="text-bad">{tr('− {0} out', fmtINR(outflow))}</span>{interest > 0 ? ` · ${tr('{0} interest', fmtINR(interest))}` : ''}</span>;
}

const figure = (n: number): string => (n < 0 ? `−${fmtINR(-n)}` : fmtINR(n));

// Confirm today's balance: the figure the account really holds, which the payments then move on from.
function ConfirmBalance({ item, expected, view, onDone }: Readonly<{ item: WorthItem; expected: number; view: WorthView; onDone: () => void }>) {
  const app = useApp();
  const worked = view.worked[item.id];
  const ahead = worked ? aheadText(recordedAhead([worked], view.entries, app.settlements, app.me, view.today)) : null;
  const [text, setText] = useState(String(Math.max(0, expected)));
  const [error, setError] = useState('');
  const save = async () => {
    const n = text.trim() === '0' ? 0 : parseAmount(text);
    if (n === null) return setError(tr('Enter an amount, with at most two decimals.'));
    const problem = await app.checkInAccounts({ [item.id]: n }, view.auto);
    if (problem) return setError(problem);
    app.toast(tr('{0} confirmed at {1}', item.n, fmtINR(n)));
    onDone();
  };
  return (
    <div className="flex flex-col gap-2.5 bg-press rounded-card p-3.5">
      <label className={ui.fieldBare}><span>{tr("Today's balance")}</span><input inputMode="decimal" value={text} onChange={(e) => { setText(e.target.value); setError(''); }} /></label>
      {canStartFrom(item, view.worked) && <p className={ui.hint}>{tr('Its payments are then counted from today; the ones before leave this list.')}</p>}
      {ahead && <p className={ui.msg()} role="note">{ahead}</p>}
      {error && <p className={ui.msg('bad')} role="alert">{error}</p>}
      <div className="flex gap-2.5 [&>*]:flex-1">
        <button type="button" className={ui.btn()} onClick={() => void save()}>{tr('Confirm')}</button>
        <button type="button" className={ui.btn('outline')} onClick={onDone}>{tr('Cancel')}</button>
      </div>
    </div>
  );
}

// A card set up in Settings: its figure comes from its ledger, so its page is the place to look.
function CardLine({ owed, cardId, readOnly, onEditItem }: Readonly<{ owed: number; cardId: string; readOnly: boolean; onEditItem: () => void }>) {
  return (
    <div className="flex flex-col gap-3">
      <span className="text-[32px] leading-[38px] font-extrabold tabular-nums">{owed < 0 ? `− ${fmtINR(-owed)}` : fmtINR(owed)}</span>
      <p className="m-0 text-[14px] leading-5 text-muted">{tr('Worked out from what you paid with the card and its bills.')}</p>
      <Link to="/settings/$part" params={{ part: 'cards' }} search={{ card: cardId }} className={ui.btn()}>{tr('Open the card')}</Link>
      {!readOnly && <button type="button" className={ui.btn('ghost')} onClick={onEditItem}>{tr('Rename it, or remove it')}</button>}
    </div>
  );
}

// The figure and how it was worked out, the payments that moved it, what moves it, and confirming today's balance.
function WorkedPart({ item, s, w, view, readOnly, onChange, onStart }: Readonly<{ item: WorthItem; s: AccountSettings; w: Worked; view: WorthView; readOnly: boolean; onChange: () => void; onStart: () => void }>) {
  const app = useApp();
  const [confirming, setConfirming] = useState(false);
  const names = new Map(Object.values(app.goals).filter((g): g is WorthItem => g.k === 'w').map((g) => [g.id, g.n]));
  const startable = canStartFrom(item, view.worked);
  return (
    <>
      <div className="flex flex-col gap-0.5">
        <span className="text-[13px] font-semibold text-muted">{tr('Now, estimated')}</span>
        <span className={ui.cx('text-[32px] leading-[38px] font-extrabold tabular-nums', w.value < 0 && 'text-bad')}>{figure(w.value)}</span>
        {!startable && <span className="text-[13px] text-muted">{tr('{0} confirmed on {1}', fmtINR(w.base), shortDate(w.since))}</span>}
        <InOut item={item} inflow={w.inflow} outflow={w.outflow} interest={w.interest} />
        <span className="text-[13px] text-muted">{w.flows.length === 1 ? tr('Not typed: worked out from 1 payment') : tr('Not typed: worked out from {0} payments', w.flows.length)}</span>
      </div>
      {w.value < 0 && <p className={ui.msg('bad')} role="alert">{tr('Below zero: a payment or money received is missing. Confirm what it holds today; a real overdraft goes under What you owe.')}</p>}
      {startable && (
        <div className="flex justify-between items-center gap-3 bg-press rounded-card px-3.5 py-2">
          <span className="flex flex-col">{w.at === null
            ? <><span className="text-[15px] font-semibold">{tr('Counting from {0}', shortDate(dayAfter(w.since)))}</span><span className="text-[13px] text-muted">{tr('It held {0} at the start of that day', fmtINR(w.base))}</span></>
            : <><span className="text-[15px] font-semibold">{tr('Counting from {0}', shortDate(w.since))}</span><span className="text-[13px] text-muted">{tr('It held {0} when it was confirmed that day', fmtINR(w.base))}</span></>}</span>
          {!readOnly && <button type="button" className={LINK} onClick={onStart}>{tr('Change')}</button>}
        </div>
      )}
      {w.flows.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 className={H}>{w.flows.length === 1 ? tr('1 payment') : tr('{0} payments', w.flows.length)}</h4>
          <ul className="list-none m-0 p-0">
            {w.flows.slice(0, 40).map((f, i) => (
              <li key={`${f.entry}${f.kind}`} className={ui.cx('grid grid-cols-[52px_minmax(0,1fr)_auto] gap-2.5 items-center min-h-[52px] py-1.5', i > 0 && 'border-t border-line')}>
                <span className="text-[12px] font-semibold text-muted uppercase">{shortDate(f.date)}</span>
                <span className="flex flex-col min-w-0"><span className="text-[15px] font-semibold truncate">{f.label}</span><span className="text-[13px] text-muted truncate">{flowLine(f, names)}</span></span>
                <span className={ui.cx('text-[15px] font-bold tabular-nums', effectOf(item, f.amount) >= 0 ? 'text-good' : '')}>{signed(effectOf(item, f.amount))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex justify-between items-center"><h4 className={H}>{tr('What moves this account')}</h4>{!readOnly && <button type="button" className={LINK} onClick={onChange}>{tr('Change')}</button>}</div>
      <p className="m-0 text-[14px] leading-5">{movedBy(s)}</p>
      {!readOnly && (confirming
        ? <ConfirmBalance item={item} expected={w.value} view={view} onDone={() => setConfirming(false)} />
        : <button type="button" className={ui.btn('outline')} onClick={() => setConfirming(true)}>{tr("Confirm today's balance")}</button>)}
    </>
  );
}

type Part = 'view' | 'settings' | 'start';

// onEditItem: the item's own form (its name, its kind, or removing it).
export function AccountView({ item, view, editing = false, onDone, onEditItem }: Readonly<{ item: WorthItem; view: WorthView; editing?: boolean; onDone: () => void; onEditItem: () => void }>) {
  const app = useApp();
  const s = settingsOf(item);
  const w = view.worked[item.id];
  const readOnly = worthLocked(app.goals);
  const [part, setPart] = useState<Part>(editing || !s ? 'settings' : 'view');
  const [error, setError] = useState('');
  const saveSettings = async (next: AccountSettings | null) => {
    const problem = await app.setAccount(item.id, next, view.auto);
    if (problem) return setError(problem);
    app.toast(next ? tr('{0} is worked out from your payments now', item.n) : tr('{0} is kept by hand now', item.n));
    if (next) { setError(''); setPart('view'); } else onDone();
  };
  const intro = `${classLabel(item.s, item.c)}${s ? ` · ${movedBy(s)}` : ''}`;
  const titles: Record<Part, string> = { view: item.n, settings: tr('What moves {0}', item.n), start: tr('{0}: count payments from', item.n) };
  const back = () => { setError(''); if (part === 'view' || !s) onDone(); else setPart('view'); };
  return (
    <PageDialog title={titles[part]} back={part === 'view' || !s ? tr('Plan') : item.n} intro={part === 'view' ? intro : undefined} onClose={back}>
      {readOnly && <p className={ui.msg()} role="note">{tr('Update Hisaab on this device: here your net worth can be read, not changed.')}</p>}
      {w?.card && <CardLine owed={w.value} cardId={w.card} readOnly={readOnly} onEditItem={onEditItem} />}
      {!w?.card && part === 'view' && s && w && <WorkedPart item={item} s={s} w={w} view={view} readOnly={readOnly} onChange={() => { setError(''); setPart('settings'); }} onStart={() => setPart('start')} />}
      {!w?.card && part === 'settings' && !readOnly && <AccountSettingsForm item={item} start={s ?? NO_SETTINGS} error={error} onSave={(next) => void saveSettings(next)} onCancel={back} onKeepByHand={s ? () => void saveSettings(null) : undefined} />}
      {!w?.card && part === 'start' && !readOnly && <StartForm item={item} view={view} onDone={() => setPart('view')} />}
      {!w?.card && part === 'view' && !readOnly && <button type="button" className={ui.btn('ghost')} onClick={onEditItem}>{tr('Correct or rename it, or remove it')}</button>}
    </PageDialog>
  );
}
