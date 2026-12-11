import { useEffect, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import { useApp } from '../../data/context.tsx';
import { moveNote } from '../../core/groupRepeats.ts';
import { activeMembers, computeShares } from '../../core/groups.ts';
import { fmtINR, isoDate, parseAmount } from '../../core/logic.ts';
import type { Entry, EntryKind, NewEntryInput } from '../../core/logic.ts';
import { dayProblem, latestDay } from './formChecks.ts';
import { KindCategory } from './KindCategory.tsx';
import { KindSwitch } from './KindSwitch.tsx';
import { HistoryList } from './HistoryList.tsx';
import { PhotoStrip } from './PhotoStrip.tsx';
import { BillTo, PayChips } from './PayChips.tsx';
import { PaidWith } from './PaidWith.tsx';
import { billDefault, isBill, linkFor, payProblem, rememberCard } from './payChoice.ts';
import type { PayChoice, PaySave } from './payChoice.ts';
import { SplitEditor, splitFromEntry } from './SplitEditor.tsx';
import type { SplitState } from './SplitEditor.tsx';
import { Icon } from '../../ui/Icon.tsx';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

const updatedText = (kind: EntryKind, amount: number, category: string): string =>
  kind === 'in' ? tr('Updated income {0} · {1}', fmtINR(amount), category) : tr('Updated {0} · {1}', fmtINR(amount), category);

function editTitle(shared: boolean, kind: EntryKind): string {
  if (shared) return tr('Edit shared expense');
  return kind === 'in' ? tr('Edit income') : tr('Edit payment');
}

export function EditDialog({ entry, onClose }: Readonly<{ entry: Entry; onClose: () => void }>) {
  const app = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const [amount, setAmount] = useState(String(entry.amount));
  const [category, setCategory] = useState(entry.category);
  const [kind, setKind] = useState<EntryKind>(entry.kind ?? 'out');
  const link = app.cardView.link(entry.id);
  const [pay, setPay] = useState<PayChoice>({ method: entry.method, card: entry.method === 'Card' ? link?.card ?? null : null });
  const [billTo, setBillTo] = useState<string | null>(link?.to_card ?? app.cardView.billTo.get(entry.id)?.id ?? null); // the card it pays today stays the one
  const [note, setNote] = useState(entry.note);
  const [date, setDate] = useState(entry.entry_date);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');

  // A shared expense: editable only while this account is in the group, and not once someone it names has left, because
  // changing its amount, people or existence would silently change that person's balance.
  const shared = Boolean(entry.group_id);
  const inGroup = shared && app.groups.some((g) => g.id === entry.group_id);
  const people = activeMembers(app.members, entry.group_id ?? '');
  const named = [entry.paid_by, ...Object.keys(entry.shares ?? {})];
  const frozen = shared && named.some((u) => !people.some((m) => m.user_id === u));
  const readOnly = shared && !inGroup;
  const [split, setSplit] = useState<SplitState>(() => splitFromEntry(entry, people));

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  // logged from a repeat with no way of paying on it: how it was paid is the person's own, and nobody else's
  const privately = entry.repeat_id !== undefined && entry.method === null && split.paidBy === app.me && app.cardView.any;
  const iPay = !shared || split.paidBy === app.me;
  const paySave: PaySave = { choice: pay, kind, category, date, private: !shared && entry.share_of === null, mine: iPay, billTo };
  const moved = moveNote(entry, app.groupRepeats.find((r) => r.id === entry.repeat_id), date, app.groupEntries, isoDate()); // its date moved away from the month a repeat logged it for
  const close = () => ref.current?.close();

  // Switching between Spent and Received starts the category again: each has its own list.
  function pickKind(k: EntryKind) {
    setKind(k);
    setCategory('');
    setError('');
  }

  async function save(ev: SubmitEvent) {
    ev.preventDefault();
    const amt = parseAmount(amount);
    if (amt === null) return setError(tr('Amount must be a positive number with at most 2 decimals.'));
    if (!category) return setError(tr('Pick a category.'));
    const badDay = dayProblem(date, isoDate());
    if (badDay) return setError(badDay);
    const badPay = payProblem(app.cards, paySave);
    if (badPay) return setError(badPay);
    const changes: Partial<NewEntryInput> = { category, method: pay.method, note: note.trim(), date, kind };
    if (!shared) changes.amount = amt;
    else if (!frozen) {
      const r = computeShares(split.mode, amt, people.map((m) => m.user_id), new Set(split.included), split.values);
      if (!r.shares) return setError(r.problem);
      if (split.paidBy !== app.me && !(app.me && app.me in r.shares)) return setError(tr('You can only record an expense that you paid or share in.'));
      changes.amount = amt;
      changes.group = { group_id: entry.group_id!, paid_by: split.paidBy, shares: r.shares };
    }
    const before = entry; // as it was when this dialog opened: what Undo goes back to
    const linkBefore = link ?? null;
    await app.updateEntry(entry.id, changes, privately ? undefined : linkFor(app.cards, paySave, link, app.cardView.billTo.get(entry.id)?.id));
    rememberCard(app.cards, pay);
    // Undo is for the person's own payments: a shared expense is also other people's, and the group has rules about changing it afterwards
    app.toast(updatedText(kind, amt, category), shared ? undefined : { label: tr('Undo'), run: async () => { await app.undoEntry(before, linkBefore); app.toast(tr('Back as it was.')); } });
    close();
  }

  async function remove() {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    const before = entry;
    // deleting a payment also deletes its receipt photos for good, which Undo cannot bring back: so no Undo for a payment that has some
    const hasPhotos = app.receipts.some((r) => r.entry_id === entry.id && !r.deleted_at);
    await app.removeEntry(entry.id);
    app.toast(tr('Deleted'), shared || hasPhotos ? undefined : { label: tr('Undo'), run: async () => { await app.undoEntry(before); app.toast(tr('Back as it was.')); } });
    close();
  }

  const deleteWords = shared ? tr('Delete shared expense') : tr('Delete payment');
  return (
    <dialog
      ref={ref}
      className="sheet"
      // a photo viewer inside this dialog also closes: React passes that close event up, so only our own counts
      onClose={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      aria-labelledby="edit-title"
    >
      <form onSubmit={save} noValidate className="flex flex-col gap-3.5">
        <div className={ui.sheetHead}>
          <h2 id="edit-title">{editTitle(shared, kind)}</h2>
          <button type="button" className={ui.iconBtn} aria-label={tr('Close')} onClick={close}><Icon name="close" size={22} /></button>
        </div>
        {readOnly && <p className={ui.msg('bad')} role="status">{tr('You are no longer in this group, so this expense can no longer be changed.')}</p>}
        {frozen && inGroup && <p className={ui.msg()} role="status">{tr('Someone this expense names has left the group, so its amount, split and deletion are locked. You can still change the category, method, note and date.')}</p>}
        {!shared && <KindSwitch value={kind} onChange={pickKind} />}
        <label className={ui.amountSm}>
          <span aria-hidden="true">₹</span>
          <input inputMode="decimal" aria-label={tr('Amount in rupees')} value={amount} onChange={(e) => setAmount(e.target.value)} disabled={readOnly || frozen} />
        </label>
        {shared && inGroup && !frozen && app.me && (
          <SplitEditor people={people} me={app.me} total={parseAmount(amount) ?? 0} value={split} onChange={(next) => { setSplit(next); setError(''); }} />
        )}
        <div className="grid grid-cols-2 gap-2.5">
          <div><label className={ui.label} htmlFor="edit-cat">{tr('Category')}</label><KindCategory kind={kind} id="edit-cat" value={category} onChange={setCategory} /></div>
          <label className={ui.fieldBare}>
            <span>{tr('Date')}</span>
            <input type="date" value={date} max={latestDay(isoDate())} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        {moved && <p className={ui.msg(moved.bad ? 'bad' : undefined)} role="status">{moved.text}</p>}
        <label className={ui.fieldBare}>
          <span>{tr('Note')}</span>
          <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </label>
        {privately ? <PaidWith entry={entry} /> : <PayChips value={pay} onChange={(v) => { setPay(v); setError(''); }} income={kind === 'in'} plain={!iPay} />}
        {isBill(app.cards, paySave) && <BillTo value={billTo ?? billDefault(app.cards, category, date)} category={category} onChange={setBillTo} />}
        {kind === 'out' && <PhotoStrip entryId={entry.id} canEdit={!readOnly} />}
        {shared && inGroup && entry.group_id && (
          <div className="flex flex-col gap-2">
            <p className={ui.label}>{tr('History')}</p>
            <HistoryList entryId={entry.id} groupId={entry.group_id} />
          </div>
        )}
        {error && <p className={ui.msg('bad')} role="alert">{error}</p>}
        <button type="submit" className={ui.btn('solid', 'none', 'min-h-[52px] text-[16px] font-bold')} disabled={readOnly}>{tr('Save changes')}</button>
        {!readOnly && !frozen && (
          <button type="button" className={ui.btn('dangerOutline', 'md')} onClick={remove}>
            {confirmDelete ? tr('Tap again to delete') : deleteWords}
          </button>
        )}
      </form>
    </dialog>
  );
}
