import { Link } from '@tanstack/react-router';
import { useApp } from '../../data/context.tsx';
import { BILL_CATEGORY, billCardOf, mainCard, usableCards } from '../../core/cards.ts';
import type { Method } from '../../core/logic.ts';
import { METHODS, catKey } from '../../core/logic.ts';
import { cardChoices, kindOf, payKindName, payKinds, pickKind } from './payChoice.ts';
import type { PayChoice, PayKind } from './payChoice.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

interface Props {
  value: PayChoice;
  onChange: (v: PayChoice) => void;
  income?: boolean; // money received: a card means it goes back on it
  plain?: boolean; // somebody else pays: only the way of paying, never a card of one's own
  hint?: string;
}

// How it is paid (version 2.4): a way of paying, and the cards of the kind chosen. With no card set up it is what it always was, with a
// way to add one. Tap a choice again to clear it.
export function PayChips({ value, onChange, income = false, plain = false, hint }: Readonly<Props>) {
  const { cards } = useApp();
  const none = usableCards(cards).length === 0;
  if (plain || none) {
    return (
      <div className="flex flex-col gap-2">
        <fieldset className={ui.chipsBare}>
          <legend>{tr('Method')}</legend>
          {METHODS.map((m: Method) => <button key={m} type="button" className={ui.chip} aria-pressed={value.method === m} onClick={() => onChange({ method: value.method === m ? null : m, card: null })}>{m}</button>)}
        </fieldset>
        {none && !plain && value.method === 'Card' && (
          <p className="m-0 text-[13px] leading-[18px] text-muted">{tr('Add your cards to see the bill and what you owe.')} <Link to="/settings/$part" params={{ part: 'cards' }} className="text-brand font-semibold">{tr('Set up cards')}</Link></p>
        )}
      </div>
    );
  }
  const kind = kindOf(cards, value);
  const list = cardChoices(cards, value);
  return (
    <div className="flex flex-col gap-2.5">
      <fieldset className={ui.chipsBare}>
        <legend>{tr('Method')}</legend>
        {payKinds(cards, value).map((k: PayKind) => <button key={k} type="button" className={ui.chip} aria-pressed={kind === k} onClick={() => onChange(pickKind(cards, k, value))}>{payKindName(k)}</button>)}
      </fieldset>
      {list.length > 1 && (
        <fieldset className={ui.chipsBare}>
          <legend>{kind === 'd' ? tr('Which debit card') : tr('Which credit card')}</legend>
          {list.map((c) => <button key={c.id} type="button" className={ui.chip} aria-pressed={value.card === c.id} onClick={() => onChange({ method: 'Card', card: c.id })}>{c.n}</button>)}
        </fieldset>
      )}
      {list.length === 1 && <p className="m-0 text-[13px] leading-[18px] text-muted">{list[0]!.n}</p>}
      {kind === 'Card' && mainCard(cards) && !income && <p className="m-0 text-[13px] leading-[18px] text-muted">{tr('Names no card: from the day it was set up, it is on {0}.', mainCard(cards)!.n)}</p>}
      {income && kind === 'c' && <p className="m-0 text-[13px] leading-[18px] text-muted">{tr('It goes back on the card and lowers what you owe.')}</p>}
      {hint && <p className="m-0 text-[13px] leading-[18px] text-muted">{hint}</p>}
    </div>
  );
}

/** The card a bill payment is for. */
export function BillTo({ value, category, onChange }: Readonly<{ value: string | null; category: string; onChange: (id: string) => void }>) {
  const { cards, cardView } = useApp();
  const own = catKey(category) !== catKey(BILL_CATEGORY) ? billCardOf(cards, category, '9999-12-31')?.n : undefined; // 2.4.2: the card whose bill a category of the person's own is
  const list = usableCards(cards, 'c');
  const owed = (id: string) => cardView.ledgers.get(id)?.owed ?? 0;
  return (
    <div className="flex flex-col gap-2">
      {list.length > 1 && (
        <fieldset className={ui.chipsBare}>
          <legend>{tr('Which card is it for')}</legend>
          {list.map((c) => <button key={c.id} type="button" className={ui.chip} aria-pressed={value === c.id} onClick={() => onChange(c.id)}>{c.n}</button>)}
        </fieldset>
      )}
      <p className={ui.msg('good')} role="status">{value && owed(value) > 0 ? tr('Moved money, not spending: the purchases in it are counted already.') : tr('Nothing is owed on this card in the app, so this counts as spending until you say what it was.')}</p>
      {own && <p className="m-0 text-[13px] leading-[18px] text-muted">{tr('{0} counts as paying {1}. Not a bill? Open the card in Settings, Cards, and tap Not a bill beside it.', category, own)}</p>}
    </div>
  );
}
