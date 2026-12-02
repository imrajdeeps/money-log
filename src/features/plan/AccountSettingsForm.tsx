import { useState } from 'react';
import { useApp } from '../../data/context.tsx';
import { settingsOf } from '../../core/accounts.ts';
import type { AccountSettings } from '../../core/accounts.ts';
import type { Goals, WorthItem } from '../../core/goals.ts';
import { METHODS, catKey } from '../../core/logic.ts';
import type { Method } from '../../core/logic.ts';
import { ask } from '../../ui/confirm.tsx';
import { methodName } from './accountText.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// What moves an account, to change (2.4.1: the questions that fit its kind, and nothing taken from another account without asking). Ways of
// paying and money received are asked for cash and bank (and cards); for anything else only when one is already ticked, so nothing hidden
// keeps working. Categories that bring money in, for every kind; how it grows, for everything but cash and bank.

const RATE = /^\d{1,2}(\.\d{1,2})?$/;
type Kind = 'plain' | 'interest' | 'market';
const kindOf = (s: AccountSettings): Kind => {
  if (s.mk) return 'market';
  return s.ir > 0 ? 'interest' : 'plain';
};

const others = (goals: Goals, id: string): { item: WorthItem; s: AccountSettings }[] =>
  Object.values(goals).flatMap((g) => {
    if (g.k !== 'w' || g.x || g.id === id) return [];
    const s = settingsOf(g);
    return s ? [{ item: g, s }] : [];
  });

function methodHint(m: Method, debt: boolean, unusual: boolean): string {
  if (unusual) return tr('Not usual here: every {0} payment leaves this, not your bank', methodName(m));
  if (debt) return tr('Spending on it raises what you owe');
  return m === 'Cash' ? tr('Cash you spend lowers it') : tr('Spending lowers it');
}

/** "Only Groww gets payments in Stocks": the first account by id keeps a category that several list (as the working-out does). */
function sharedNote(goals: Goals, item: WorthItem, cats: readonly string[]): string | null {
  for (const c of cats) {
    const with_ = others(goals, item.id).filter((o) => o.s.cat.some((x) => catKey(x) === catKey(c))).map((o) => o.item);
    if (with_.length === 0) continue;
    const first = [...with_, item].sort((a, b) => a.id.localeCompare(b.id))[0]!;
    return tr('{0} is on {1} too. One payment goes into one account: only {2} gets these.', c, with_.map((i) => i.n).join(', '), first.n);
  }
  return null;
}

/** Ways of paying and money received that another account has: asked one by one; what is not moved here is left out. */
async function takeOver(goals: Goals, item: WorthItem, start: AccountSettings, next: AccountSettings): Promise<AccountSettings> {
  const o = others(goals, item.id);
  const pay: Method[] = [];
  for (const m of next.pay) {
    const owner = start.pay.includes(m) ? undefined : o.find((x) => x.s.pay.includes(m))?.item;
    if (!owner || (await ask(tr('{0} is paid from {1} now. Pay it from {2} from now on?', methodName(m), owner.n, item.n), tr('Move it here'), 'go'))) pay.push(m);
  }
  const incOwner = next.inc && !start.inc ? o.find((x) => x.s.inc)?.item : undefined;
  const inc = next.inc && (!incOwner || (await ask(tr('Money you receive lands in {0} now. Let it land in {1} from now on?', incOwner.n, item.n), tr('Move it here'), 'go')));
  return { ...next, pay, inc };
}

export function AccountSettingsForm({ item, start, error: outer, onSave, onCancel, onKeepByHand }: Readonly<{
  item: WorthItem; start: AccountSettings; error: string; onSave: (s: AccountSettings) => void; onCancel: () => void; onKeepByHand?: () => void;
}>) {
  const app = useApp();
  const debt = item.s === 'd';
  const cash = !debt && item.c === 'liquid';
  const [s, setS] = useState(start);
  const [kind, setKind] = useState<Kind>(kindOf(start));
  const [rate, setRate] = useState(start.ir > 0 ? String(start.ir) : '');
  const [error, setError] = useState('');
  const togglePay = (m: Method) => setS({ ...s, pay: s.pay.includes(m) ? s.pay.filter((x) => x !== m) : [...s.pay, m] });
  const toggleCat = (c: string) => setS({ ...s, cat: s.cat.some((x) => catKey(x) === catKey(c)) ? s.cat.filter((x) => catKey(x) !== catKey(c)) : [...s.cat, c] });
  const methods = METHODS.filter((m) => debt || cash || start.pay.includes(m));
  const askIncome = cash || start.inc;
  const note = sharedNote(app.goals, item, s.cat);
  const save = async () => {
    if (kind === 'interest' && !(RATE.test(rate.trim()) && Number(rate) > 0 && Number(rate) <= 30)) return setError(tr('The yearly interest rate must be above 0 and at most 30, with at most two decimals.'));
    const next = await takeOver(app.goals, item, start, { ...s, ir: kind === 'interest' ? Number(rate) : 0, mk: kind === 'market' });
    onSave(next);
  };
  return (
    <div className="flex flex-col gap-3">
      {methods.length + (askIncome ? 1 : 0) > 0 && (
        <div className={ui.tickCard}>
          {methods.map((m) => (
            <label key={m} className={ui.tickRow}>
              <input type="checkbox" checked={s.pay.includes(m)} onChange={() => togglePay(m)} />
              <span><b>{tr('Payments by {0}', methodName(m))}</b><small>{methodHint(m, debt, !debt && !cash)}</small></span>
            </label>
          ))}
          {askIncome && (
            <label className={ui.tickRow}>
              <input type="checkbox" checked={s.inc} onChange={(e) => setS({ ...s, inc: e.target.checked })} />
              <span><b>{tr('Money you receive')}</b><small>{cash ? tr('Salary, refunds and cashback raise it') : tr('Not usual here: salary, refunds and cashback raise this, not your bank')}</small></span>
            </label>
          )}
        </div>
      )}
      <fieldset className={ui.chipsBare}>
        <legend className="text-[13px] font-semibold mb-2">{debt ? tr('Payments in these categories pay it off') : tr('Payments in these categories come into it')}</legend>
        {app.categories.map((c) => <button key={c.name} type="button" className={ui.chipTick} aria-pressed={s.cat.some((x) => catKey(x) === catKey(c.name))} onClick={() => toggleCat(c.name)}>{c.name}</button>)}
      </fieldset>
      {note && <p className={ui.msg()} role="note">{note}</p>}
      {!debt && !cash && (
        <div className={ui.segment(3)} role="radiogroup" aria-label={tr('How it grows')}>
          <button type="button" role="radio" className={ui.segBtn} aria-checked={kind === 'plain'} onClick={() => setKind('plain')}>{tr('Neither')}</button>
          <button type="button" role="radio" className={ui.segBtn} aria-checked={kind === 'interest'} onClick={() => setKind('interest')}>{tr('Interest')}</button>
          <button type="button" role="radio" className={ui.segBtn} aria-checked={kind === 'market'} onClick={() => setKind('market')}>{tr('Market value')}</button>
        </div>
      )}
      {kind === 'interest' && <label className={ui.fieldBare}><span>{tr('Yearly interest rate (%), for FD, RD or PPF')}</span><input inputMode="decimal" value={rate} onChange={(e) => { setRate(e.target.value); setError(''); }} /></label>}
      {kind === 'market' && <p className="m-0 text-[13px] text-muted">{tr('Mutual funds or stocks: what you put in is added, and the check-in asks what it is worth.')}</p>}
      {(error || outer) && <p className={ui.msg('bad')} role="alert">{error || outer}</p>}
      <div className="flex gap-2.5 [&>*]:flex-1">
        <button type="button" className={ui.btn()} onClick={() => void save()}>{tr('Save')}</button>
        <button type="button" className={ui.btn('outline')} onClick={onCancel}>{tr('Cancel')}</button>
      </div>
      {onKeepByHand && <button type="button" className={ui.btn('ghost')} onClick={onKeepByHand}>{tr('Keep it by hand instead')}</button>}
    </div>
  );
}
