import { useEffect, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import { useApp } from '../../data/context.tsx';
import { MAX_NAME } from '../../core/categories.ts';
import type { RenameReady } from '../../core/renameCategory.ts';
import { fmtINR } from '../../core/logic.ts';
import { Icon } from '../../ui/Icon.tsx';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

type Ready = RenameReady;

// What a rename will move, said before it is done (docs/prd-rename-category.md).
function WhatMoves({ plan }: Readonly<{ plan: Ready }>) {
  const merge = plan.kind === 'merge';
  return (
    <div className="flex flex-col gap-2 mt-3">
      <p className="m-0 text-[15px] leading-[22px]">
        {merge
          ? tr('{0} is already a category. Move everything in {1} into it and remove {1}?', plan.to, plan.from)
          : tr('Rename {0} to {1}?', plan.from, plan.to)}
      </p>
      <ul className="m-0 pl-5 text-[14px] leading-[21px] text-muted">
        <li>{tr('Payments that move: {0}', plan.shown)}</li>
        {plan.repeats > 0 && <li>{tr('Repeats that move: {0}', plan.repeats)}</li>}
        {plan.goals > 0 && <li>{merge ? tr('Goals that will count all of {0}: {1}', plan.to, plan.goals) : tr('Goals that move: {0}', plan.goals)}</li>}
        {plan.budget > 0 && <li>{tr('Monthly budget after: {0}', fmtINR(plan.budget))}</li>}
        {plan.toGroup !== plan.fromGroup && <li>{tr('They will count under {0}.', tr(plan.toGroup))}</li>}
        <li>{tr('Group expenses keep the name {0}.', plan.from)}</li>
      </ul>
      {merge && <p className="m-0 text-[14px] text-bad">{tr('This cannot be undone.')}</p>}
    </div>
  );
}

/** Rename one of the person's own categories, or merge it into another, as a sheet. */
export function RenameCategory({ from, onClose, onDone }: Readonly<{ from: string; onClose: () => void; onDone?: (to: string) => void }>) {
  const app = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(from);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<Ready | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // the dialog puts the cursor on its first button, and the menu it was opened from hands focus back as it closes: after both, start on the name
    const f = requestAnimationFrame(() => field.current?.select());
    return () => cancelAnimationFrame(f);
  }, []);
  const close = () => ref.current?.close();

  async function run(agreed: Ready) {
    setBusy(true);
    const r = await app.renameCategory(from, name, agreed);
    setBusy(false);
    if (!r.ok) { setPlan(r.again ?? null); setError(r.error); return; } // changed while syncing: show what it is now, ask again
    onDone?.(r.to);
    app.toast(r.kind === 'merge' ? tr('Moved into {0}', r.to) : tr('Renamed to {0}', r.to));
    close();
  }

  function check(ev: SubmitEvent) {
    ev.preventDefault();
    const p = app.previewRename(from, name);
    if (!p.ok) { setError(p.error); return; }
    if (p.kind === 'spelling') { void run(p); return; } // the same category in other letters: nothing moves, nothing to ask
    setPlan(p);
  }

  return (
    <dialog
      ref={ref}
      className="sheet"
      onClose={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onCancel={(e) => { if (busy) e.preventDefault(); }}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) close(); }}
      aria-labelledby="rename-category-title"
    >
      <form onSubmit={check} noValidate>
        <div className={ui.cx(ui.sheetHead, 'mt-2.5')}>
          <h2 id="rename-category-title">{tr('Rename {0}', from)}</h2>
          <button type="button" className={ui.iconBtn} aria-label={tr('Close')} disabled={busy} onClick={close}><Icon name="close" size={22} /></button>
        </div>
        {plan ? (
          <>
            <WhatMoves plan={plan} />
            <p className={ui.msg('bad')} role="alert" hidden={!error}>{error}</p>
            <div className={ui.btnRow}>
              <button type="button" className={ui.btn()} disabled={busy} onClick={() => void run(plan)}>{plan.kind === 'merge' ? tr('Move and remove') : tr('Rename')}</button>
              <button type="button" className={ui.btn('outline')} disabled={busy} onClick={() => { setPlan(null); setError(''); }}>{tr('Back')}</button>
            </div>
          </>
        ) : (
          <>
            <label className={ui.cx(ui.fieldBare, 'mt-3')}>
              <span>{tr('New name')}</span>
              <input ref={field} value={name} maxLength={MAX_NAME} onChange={(e) => { setName(e.target.value); setError(''); }} />
            </label>
            <p className={ui.msg('bad')} role="alert" hidden={!error}>{error}</p>
            <div className={ui.btnRow}>
              <button type="submit" className={ui.btn()} disabled={busy}>{tr('Save')}</button>
              <button type="button" className={ui.btn('outline')} onClick={close}>{tr('Cancel')}</button>
            </div>
          </>
        )}
      </form>
    </dialog>
  );
}
