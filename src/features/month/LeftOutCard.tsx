import { useId } from 'react';
import { useApp } from '../../data/context.tsx';
import { leftKept, shareSwitches, sharesFrom } from '../../data/phonePrefs.ts';
import { countFrom, leftKey, leftOut, leftOutText, moreText, twinText, withCounted, withoutCounted } from '../../core/groupShares.ts';
import type { LeftOut } from '../../core/groupShares.ts';
import { shortDate } from '../../core/format.ts';
import { catKey, isoDate } from '../../core/logic.ts';
import type { Group } from '../../core/logic.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// What friends added in your groups that this month leaves out (2.3.9), and why. It asks, or (decided, or a month that is over) only says so
// with the way to change it. Count it is the group's "In my month" on this device, from the 1st of this month.

function Ask({ l }: Readonly<{ l: LeftOut }>) {
  const app = useApp();
  const textId = useId();
  const today = isoDate();
  const day = shortDate(countFrom(today).from);
  const back = () => app.toast(tr('Back as it was.'));
  const count = () => {
    const before = shareSwitches.load()[l.id];
    shareSwitches.save(withCounted(shareSwitches.load(), l.id, today));
    app.toast(tr('{0} counts from {1}', l.name, day), { label: tr('Undo'), run: () => {
      const now = shareSwitches.load();
      const undone = withoutCounted(now, l.id, today, before);
      if (undone !== now) { shareSwitches.save(undone); back(); } // a later choice stays
    } });
  };
  const leave = () => {
    const key = leftKey(l.id, l.from);
    leftKept.save([...leftKept.load(), key]);
    app.toast(tr('Left as it is'), { label: tr('Undo'), run: () => { leftKept.save(leftKept.load().filter((k) => k !== key)); back(); } });
  };
  return (
    <div role="note" className="bg-warn-bg rounded-xl p-3 flex flex-col gap-2.5">
      <span id={textId} className="text-[14px] leading-5 text-ink">{[leftOutText(l), moreText(l, today), twinText(l)].filter(Boolean).join(' ')}</span>
      <div className="flex gap-2 flex-wrap">
        <button type="button" aria-describedby={textId} className={ui.btn(l.twin ? 'outline' : 'solid', 'none', 'min-h-11 px-4 text-[15px]')} onClick={count}>{tr('Count it from {0}', day)}</button>
        <button type="button" aria-describedby={textId} className={ui.btn(l.twin ? 'solid' : 'outline', 'none', 'min-h-11 px-4 text-[15px]')} onClick={leave}>{tr('Leave it out')}</button>
      </div>
    </div>
  );
}

// group: Month shows only that group's categories, so only what belongs there is said.
export function LeftOutCard({ month, group, onGroup }: Readonly<{ month: string; group: Group | undefined; onGroup: (id: string) => void }>) {
  const app = useApp();
  const sw = shareSwitches.use();
  const kept = leftKept.use();
  const defaultFrom = sharesFrom.use() || isoDate();
  const shown = (category: string) => !group || app.categories.some((c) => c.group === group && catKey(c.name) === catKey(category));
  const list = leftOut({ groupEntries: app.groupEntries, mine: app.entries, groups: app.groups, sw, me: app.me, defaultFrom, month, today: isoDate(), kept, shown });
  if (list.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={tr('Not counted in this month')}>
      {list.map((l) => (l.ask ? <Ask key={l.id} l={l} /> : (
        <p key={l.id} className="m-0 text-[13px] leading-[18px] text-muted">{leftOutText(l)}{' '}<button type="button" className={ui.linkBtn} onClick={() => onGroup(l.id)}>{tr('Change')}</button></p>
      )))}
    </section>
  );
}
