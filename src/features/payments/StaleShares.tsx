import { useMemo } from 'react';
import { useApp } from '../../data/context.tsx';
import { keptKey, shareFix, staleShares, staleText } from '../../core/groupShares.ts';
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

export function StaleShareNote({ s }: Readonly<{ s: StaleShare }>) {
  const app = useApp();
  const fix = async () => {
    const before = s.mine; // what Undo goes back to
    // removing a payment also removes its photos for good, which Undo cannot bring back
    const photos = s.gone && app.receipts.some((r) => r.entry_id === before.id && !r.deleted_at);
    if (s.gone) await app.removeEntry(before.id);
    else await app.updateEntry(before.id, shareFix(s));
    app.toast(s.gone ? tr('Removed from your budget') : tr('Your share is updated'), photos ? undefined : { label: tr('Undo'), run: async () => { await app.undoEntry(before); app.toast(tr('Back as it was.')); } });
  };
  return (
    <div role="note" className="bg-warn-bg rounded-xl p-3 flex flex-col gap-2.5">
      <span className="text-[14px] leading-5 text-ink">{staleText(s)}</span>
      <div className="flex gap-2 flex-wrap">
        <button type="button" className={ui.btn('solid', 'none', 'min-h-11 px-4 text-[15px]')} onClick={() => void fix()}>{s.gone ? tr('Remove my share') : tr('Update my share')}</button>
        <button type="button" className={ui.btn('outline', 'none', 'min-h-11 px-4 text-[15px]')} onClick={() => sharesKept.save([...sharesKept.load(), keptKey(s)])}>{tr('Leave it as it is')}</button>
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
