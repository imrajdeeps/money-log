import { useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useApp } from '../../data/context.tsx';
import { allCards, cardOf, mainCard } from '../../core/cards.ts';
import type { Card } from '../../core/cards.ts';
import { shortDate } from '../../core/format.ts';
import { fmtINR } from '../../core/logic.ts';
import type { Entry } from '../../core/logic.ts';
import { ExpenseDialog } from '../payments/index.ts';
import { Icon } from '../../ui/Icon.tsx';
import { CardForm } from './CardForm.tsx';
import { CardPage } from './CardPage.tsx';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// Settings, Cards (version 2.4): the cards, adding one, and each card's page (?card=<id>, so the back button and a link work).

function CardRow({ card, onOpen, first }: Readonly<{ card: Card; onOpen: () => void; first: boolean }>) {
  const app = useApp();
  const l = app.cardView.ledgers.get(card.id);
  const bill = l?.bills[0];
  const bank = card.acc ? app.goals[card.acc] : undefined;
  let billWords = '';
  if (bill) billWords = bill.overdue ? tr('bill {0} overdue since {1}', fmtINR(bill.left), shortDate(bill.due)) : tr('bill {0} due {1}', fmtINR(bill.left), shortDate(bill.due));
  let owedWords = '';
  if (l) owedWords = l.owed < 0 ? `− ${fmtINR(-l.owed)}` : fmtINR(l.owed);
  const about = [
    mainCard(app.cards)?.id === card.id ? tr('Main card') : '', card.off ? tr('No longer used') : '',
    billWords,
    card.y === 'd' && bank?.k === 'w' ? tr('takes from {0}', bank.n) : '',
  ].filter(Boolean).join(' · ');
  return (
    <li className={first ? '' : 'border-t border-line'}>
      <button type="button" onClick={onOpen} className="w-full grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-center min-h-[64px] py-2 px-0 border-0 bg-transparent text-ink text-left cursor-pointer [font-family:inherit]">
        <span className="flex flex-col min-w-0"><span className="text-[15px] font-semibold">{card.n}</span><span className={ui.cx('text-[13px] leading-[18px]', bill?.overdue ? 'text-bad' : 'text-muted')}>{about}</span></span>
        <span className="flex items-center gap-1.5 text-[15px] font-bold tabular-nums">{owedWords}<span className="text-muted flex"><Icon name="chevron" size={18} /></span></span>
      </button>
    </li>
  );
}

function List({ title, cards, onOpen }: Readonly<{ title: string; cards: Card[]; onOpen: (id: string) => void }>) {
  if (cards.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-[16px] leading-[22px] font-[650] text-ink">{title}</h3>
      <ul className="list-none m-0 px-4 bg-card border border-line rounded-card">{cards.map((c, i) => <CardRow key={c.id} card={c} first={i === 0} onOpen={() => onOpen(c.id)} />)}</ul>
    </section>
  );
}

// Expenses friends added that the person paid, and how is not said yet.
function Waiting() {
  const app = useApp();
  const [open, setOpen] = useState<Entry | null>(null);
  const list = [...app.cardView.waiting].sort((a, b) => b.entry_date.localeCompare(a.entry_date));
  const group = (id: string | null) => app.groups.find((g) => g.id === id);
  if (list.length === 0 && !open) return null;
  const g = open ? group(open.group_id) : undefined;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-[16px] leading-[22px] font-[650] text-ink">{tr('Waiting for you')}</h3>
      <ul className="list-none m-0 px-4 bg-card border border-line rounded-card">
        {list.map((e, i) => (
          <li key={e.id} className={i > 0 ? 'border-t border-line' : ''}>
            <button type="button" onClick={() => setOpen(e)} className="w-full grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-center min-h-[64px] py-2 px-0 border-0 bg-transparent text-ink text-left cursor-pointer [font-family:inherit]">
              <span className="flex flex-col min-w-0"><span className="text-[15px] font-semibold truncate">{e.note || e.category}{' · '}{group(e.group_id)?.name ?? ''}</span><span className="text-[13px] text-muted">{tr('You paid {0} on {1}', fmtINR(e.amount), shortDate(e.entry_date))}</span></span>
              <span className="text-[14px] font-[650] text-brand">{tr('How?')}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="m-0 text-[13px] leading-[18px] text-muted">{tr('Expenses a friend added that you paid leave your bank until you say how you paid.')}</p>
      {open && g && <ExpenseDialog key={open.id} entry={open} group={g} onClose={() => setOpen(null)} />}
    </section>
  );
}

export function CardsCard() {
  const app = useApp();
  const navigate = useNavigate();
  const search = useSearch({ from: '/settings/$part', shouldThrow: false });
  const [adding, setAdding] = useState(false);
  const card = cardOf(app.cards, search?.card);
  const open = (id?: string) => { setAdding(false); void navigate({ to: '/settings/$part', params: { part: 'cards' }, search: id ? { card: id } : {} }); };
  const all = allCards(app.cards);
  if (card) {
    return (
      <div className="flex flex-col gap-2">
        <button type="button" className={ui.backLink} onClick={() => open()}><Icon name="back" size={20} stroke={2} />{tr('Cards')}</button>
        <CardPage key={card.id} card={card} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {all.length === 0 && !adding && <p className="m-0 text-[14px] leading-5 text-muted">{tr('Add the cards you pay with: pick one when you pay, see each bill and its due day, and paying it is not counted as spending twice. No card number is asked or kept.')}</p>}
      <List title={tr('Credit cards')} cards={all.filter((c) => c.y === 'c')} onOpen={open} />
      <List title={tr('Debit cards')} cards={all.filter((c) => c.y === 'd')} onOpen={open} />
      <Waiting />
      {adding ? <CardForm card={null} onDone={(id) => open(id)} onCancel={() => setAdding(false)} /> : <button type="button" className={ui.btn()} onClick={() => setAdding(true)}>{tr('Add a card')}</button>}
      <p className={ui.msg()}>{tr('Update Hisaab on all your devices before you add a card. A device on an older version puts every card payment on one card and shows other figures. Other people\'s devices are not affected.')}</p>
    </div>
  );
}
