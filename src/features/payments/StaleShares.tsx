import { useId, useMemo } from 'react';
import { ask } from '../../ui/confirm.tsx';
import { useApp } from '../../data/context.tsx';
import { keptKey, shareFix, shareName, staleShares, staleText } from '../../core/groupShares.ts';
import type { StaleShare } from '../../core/groupShares.ts';
import { monthOf } from '../../core/logic.ts';
import { sharesKept } from '../../data/phonePrefs.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// A share added by hand whose expense was changed since (2.3.5): what no longer matches, Update my share (with Undo), or leave it. The app
// never changes it by itself: it is the person's own payment.

/** Your shares added by hand that no longer match the expense they came from. */
export function useStaleShares(): StaleShare[] {
  const app = useApp();
  const kept = sharesKept.use();
  return useMemo(() => staleShares(app.entries, [...app.groupEntries, ...app.deletedGroupEntries], app.me, kept), [app.entries, app.groupEntries, app.deletedGroupEntries, app.me, kept]);
}

/** onDone: called after a choice, so a dialog it sits in closes and the message with Undo can be reached. */
export function StaleShareNote({ s, onDone }: Readonly<{ s: StaleShare; onDone?: () => void }>) {
  const app = useApp();
  const textId = useId();
  const before = s.mine; // what Undo goes back to
  const undo = (run: () => void | Promise<void>) => ({ label: tr('Undo'), run: async () => { await run(); app.toast(tr('Back as it was.')); } });
  const update = async () => {
    await app.updateEntry(before.id, shareFix(s));
    app.toast(tr('Your share is updated'), undo(() => app.undoEntry(before)));
    onDone?.();
  };
  // asked first: after a tap the next note moves up under the finger, and a payment's photos go for good
  const remove = async () => {
    const photos = app.receipts.some((r) => r.entry_id === before.id && !r.deleted_at);
    const question = photos ? tr('Remove your share of {0} from your budget? Its photos go for good.', shareName(s.of)) : tr('Remove your share of {0} from your budget?', shareName(s.of));
    if (!(await ask(question, tr('Remove')))) return;
    await app.removeEntry(before.id);
    app.toast(tr('Removed from your budget'), photos ? undefined : undo(() => app.undoEntry(before)));
    onDone?.();
  };
  const leave = () => {
    const key = keptKey(s);
    sharesKept.save([...sharesKept.load(), key]);
    app.toast(tr('Left as it is'), undo(() => sharesKept.save(sharesKept.load().filter((k) => k !== key))));
    onDone?.();
  };
  return (
    <div role="note" className="bg-warn-bg rounded-xl p-3 flex flex-col gap-2.5">
      <span id={textId} className="text-[14px] leading-5 text-ink">{staleText(s)}</span>
      <div className="flex gap-2 flex-wrap">
        <button type="button" aria-describedby={textId} className={ui.btn('solid', 'none', 'min-h-11 px-4 text-[15px]')} onClick={() => void (s.gone ? remove() : update())}>{s.gone ? tr('Remove my share') : tr('Update my share')}</button>
        <button type="button" aria-describedby={textId} className={ui.btn('outline', 'none', 'min-h-11 px-4 text-[15px]')} onClick={leave}>{tr('Leave it as it is')}</button>
      </div>
    </div>
  );
}

/** On the Month page: the ones that are in this month, or should be. */
export function StaleSharesCard({ month }: Readonly<{ month: string }>) {
  const here = useStaleShares().filter((s) => monthOf(s.mine.entry_date) === month || (!s.gone && monthOf(s.of.entry_date) === month));
  if (here.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={tr('Shares that no longer match')}>
      {here.map((s) => <StaleShareNote key={s.mine.id} s={s} />)}
    </section>
  );
}
