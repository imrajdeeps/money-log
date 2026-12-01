import { useApp } from '../../data/context.tsx';
import { repeatPaidWith, usableCards } from '../../core/cards.ts';
import type { GroupRepeat } from '../../core/groupRepeats.ts';
import { changeFrom } from '../../core/groupRepeats.ts';
import { monthIn } from '../../core/format.ts';
import type { Entry, Method } from '../../core/logic.ts';
import { isoDate } from '../../core/logic.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

const BOX = 'flex flex-col gap-2.5 bg-card border border-line rounded-card p-4 mt-3';

/** "I paid with", on a shared expense you paid that somebody else added, or that was logged from a repeat. Only you see it. */
export function PaidWith({ entry }: Readonly<{ entry: Entry }>) {
  const app = useApp();
  const { cards, cardView } = app;
  if (!cardView.any) return null;
  const now = cardView.paidWith(entry);
  const list = usableCards(cards);
  const shown = now.card && !list.some((c) => c.id === now.card!.id) ? [...list, now.card] : list;
  const save = (how: Method | null, card: string | null) => { void app.cardActions.setLinks([{ id: entry.id, patch: { how, card, ...(card !== (cardView.link(entry.id)?.card ?? null) ? { bill: null } : {}), ...(how === 'Card' ? {} : { amount: null, day: null }) } }]); };
  const chosen = !now.asIs && !now.waiting;
  return (
    <section className={BOX}>
      <fieldset className={ui.chipsBare}>
        <legend>{tr('I paid with')}</legend>
        {shown.map((c) => <button key={c.id} type="button" className={ui.chip} aria-pressed={now.card?.id === c.id} onClick={() => (now.card?.id === c.id ? save(null, null) : save('Card', c.id))}>{c.n}</button>)}
        {(['UPI', 'Cash', 'Other'] as const).map((m) => <button key={m} type="button" className={ui.chip} aria-pressed={chosen && !now.card && now.method === m} onClick={() => save(chosen && !now.card && now.method === m ? null : m, null)}>{m}</button>)}
      </fieldset>
      <p className="m-0 text-[13px] leading-[18px] text-muted">{now.waiting ? tr('It leaves your bank until you say how you paid.') : ''} {tr('Only you see this. Nothing changes for the group.')}</p>
    </section>
  );
}

/** "I pay with", on a shared repeat you pay: from the first month that is not logged yet. */
export function RepeatPaidWith({ r, me }: Readonly<{ r: GroupRepeat; me: string }>) {
  const app = useApp();
  if (!app.cardView.any || r.paid_by !== me) return null;
  const from = changeFrom(r, isoDate(), app.groupEntries);
  const now = repeatPaidWith(app.cards, r.id, from);
  const save = (card: string | null) => {
    void app.cardActions.setRepeatPay(r.id, from, card).then(() => app.toast(tr('Saved from {0}', monthIn(from, isoDate()))));
  };
  return (
    <section className={BOX}>
      <fieldset className={ui.chipsBare}>
        <legend>{tr('I pay with')}</legend>
        <button type="button" className={ui.chip} aria-pressed={now === 'bank'} onClick={() => save(null)}>{tr('Bank')}</button>
        {usableCards(app.cards).map((c) => <button key={c.id} type="button" className={ui.chip} aria-pressed={now !== null && now !== 'bank' && now.id === c.id} onClick={() => save(c.id)}>{c.n}</button>)}
      </fieldset>
      <p className="m-0 text-[13px] leading-[18px] text-muted">{tr('From {0}, whoever logs it. Months already logged stay where they were. Only you see this.', monthIn(from, isoDate()))}</p>
    </section>
  );
}
