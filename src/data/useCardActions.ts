import { worthLocked } from '../core/features.ts';
import { useCallback, useMemo } from 'react';
import type { RefObject } from 'react';
import * as C from '../core/cards.ts';
import type { CardEdit, CardInput, Cards, CardsResult, FixInput } from '../core/cards.ts';
import { keepLink, setLink } from '../core/cardLinks.ts';
import type { CardLinks, LinkPatch } from '../core/cardLinks.ts';
import { addCategory, categoryList } from '../core/categories.ts';
import { isoDate, newId } from '../core/logic.ts';
import type { Engine } from './appApi.ts';
import { settingsOf } from '../core/accounts.ts';
import { addWorthItem } from '../core/worth.ts';
import type { CardsBlock, GoalsBlock, MineBlock } from './sync.ts';

export type CardResult = { ok: true; id: string } | { ok: false; error: string };

/** What can be done with the cards (version 2.4). Like the other blocks: read, changed and written in one storage transaction. */
export interface CardActions {
  add: (i: CardInput, withItem: boolean) => Promise<CardResult>; // withItem: net worth is worked out, so a credit card gets a line there
  newItem: (id: string) => Promise<void>; // a line of its own in net worth: the person chose a new one
  giveItems: () => Promise<void>; // a line in net worth for every credit card that has none (once it is worked out from accounts)
  edit: (id: string, i: CardEdit) => Promise<CardResult>;
  remove: (id: string) => Promise<void>;
  setOff: (id: string, off: boolean) => Promise<void>;
  makeMain: (id: string) => Promise<void>;
  setOpening: (id: string, bill: number) => Promise<void>;
  removeBillCategory: (id: string, category: string) => Promise<void>; // 2.4.2: its payments are spending again
  addFix: (i: FixInput) => Promise<void>;
  removeFix: (id: string) => Promise<void>;
  setRepeatPay: (repeat: string, month: string, card: string | null) => Promise<void>;
  setRecurCard: (recurring: string, card: string | null) => Promise<void>;
  keepCopies: (patches: readonly { id: string; patch: LinkPatch }[]) => Promise<void>; // what the app keeps by itself
  setLinks: (patches: readonly { id: string; patch: LinkPatch }[]) => Promise<void>;
}

export function useCardActions(engRef: RefObject<Engine | null>, afterChange: () => Promise<void>): CardActions {
  const change = useCallback(async (f: (cards: Cards, nowIso: string) => Cards) => {
    const e = engRef.current;
    if (!e) return;
    const nowIso = new Date().toISOString();
    await e.store.mutateMeta<CardsBlock>('cards', (cur) => {
      const before = cur?.items ?? {};
      const next = f(before, nowIso);
      return next === before ? undefined : { items: next, dirty: 1 };
    });
    await afterChange();
  }, [engRef, afterChange]);

  const run = useCallback(async (f: (cards: Cards, nowIso: string) => CardsResult): Promise<CardResult> => {
    const out: { result: CardResult } = { result: { ok: false, error: '' } };
    await change((cards, nowIso) => {
      const r = f(cards, nowIso);
      out.result = r.ok ? { ok: true, id: r.id } : r;
      return r.ok ? r.cards : cards;
    });
    return out.result;
  }, [change]);

  // The bill's category: one of the person's own lists, so every device (older ones too) shows it.
  const withBillCategory = useCallback(async () => {
    const nowIso = new Date().toISOString();
    await engRef.current?.store.mutateMeta<MineBlock>('mine', (cur) => {
      const mine = cur?.items ?? {};
      const r = addCategory(mine, categoryList(mine), C.BILL_CATEGORY, 'Spending', nowIso);
      return r.ok ? { items: r.mine, dirty: 1 } : undefined;
    });
  }, [engRef]);

  // A line in net worth for a new credit card, so it is never missing there when net worth is worked out from accounts. With fresh it is always
  // a new one: the person saw the lines there are and chose none of them, so none is guessed (it may be another card's).
  const giveItem = useCallback(async (id: string, fresh: boolean) => {
    const e = engRef.current;
    const card = C.cardOf((await e?.store.getMeta<CardsBlock>('cards'))?.items ?? {}, id);
    if (!e || !card) return;
    const nowIso = new Date().toISOString();
    const made: { item: string | null; cats: readonly string[] } = { item: null, cats: [] };
    const all = (await e.store.getMeta<CardsBlock>('cards'))?.items ?? {};
    await e.store.mutateMeta<GoalsBlock>('goals', (cur) => {
      const before = cur?.items ?? {};
      if (worthLocked(before)) return undefined; // 2.4.1: a newer version keeps net worth: no line is added here
      const there = fresh ? null : C.itemFor(all, id, before);
      if (there) { made.item = there.id; made.cats = (settingsOf(there)?.cat ?? []).filter(C.looksLikeBill); return undefined; } // the line it has already; only categories named as a bill come along unasked (2.4.2)
      const r = addWorthItem(before, { name: card.n, side: 'd', cls: 'card', amount: String(card.o), emi: '', rate: '' }, isoDate(), nowIso);
      if (!r.ok) return undefined;
      made.item = Object.keys(r.items).find((k) => !Object.hasOwn(before, k)) ?? null;
      return { items: r.items, dirty: 1 };
    });
    const days = card.days.at(-1);
    if (made.item) await change((cards, now) => { const r = C.editCard(cards, id, { name: card.n, statementDay: days?.s ?? 1, dueDay: days?.u ?? 1, account: made.item, cats: made.cats }, isoDate(), now); return r.ok ? r.cards : cards; });
  }, [engRef, change]);

  return useMemo<CardActions>(() => ({
    add: async (i, withItem) => {
      const r = await run((cards, nowIso) => C.addCard(cards, i, isoDate(), nowIso, newId()));
      if (!r.ok || i.kind !== 'c') return r;
      await withBillCategory();
      if (withItem && i.account === null) await giveItem(r.id, true);
      await afterChange();
      return r;
    },
    newItem: async (id) => { await giveItem(id, true); await afterChange(); },
    giveItems: async () => {
      const cards = (await engRef.current?.store.getMeta<CardsBlock>('cards'))?.items ?? {};
      const goals = (await engRef.current?.store.getMeta<GoalsBlock>('goals'))?.items ?? {};
      const gone = (id: string | null) => { const it = id ? goals[id] : undefined; return it?.k !== 'w' || it.x === 1; };
      for (const c of C.creditCards(cards)) if (gone(c.acc)) await giveItem(c.id, false);
      await afterChange();
    },
    edit: (id, i) => run((cards, nowIso) => C.editCard(cards, id, i, isoDate(), nowIso)),
    remove: (id) => change((cards, nowIso) => C.removeCard(cards, id, nowIso)),
    setOff: (id, off) => change((cards, nowIso) => C.setCardOff(cards, id, off, isoDate(), nowIso)),
    makeMain: (id) => change((cards, nowIso) => C.makeMain(cards, id, isoDate(), nowIso)),
    setOpening: (id, bill) => change((cards, nowIso) => C.setOpening(cards, id, bill, nowIso)),
    removeBillCategory: (id, category) => change((cards, nowIso) => C.removeBillCategory(cards, id, category, nowIso)),
    addFix: async (i) => { await run((cards, nowIso) => C.addFix(cards, i, nowIso)); },
    removeFix: (id) => change((cards, nowIso) => C.removeFix(cards, id, nowIso)),
    setRepeatPay: (repeat, month, card) => change((cards, nowIso) => C.setRepeatPay(cards, repeat, month, card, nowIso)),
    setRecurCard: (recurring, card) => change((cards, nowIso) => C.setRecurCard(cards, recurring, card, nowIso)),
    keepCopies: async (patches) => {
      const e = engRef.current;
      if (!e || patches.length === 0) return;
      await e.store.mutateMeta<CardLinks>('cardLinks', (cur) => patches.reduce((l, p) => keepLink(l, p.id, p.patch), cur ?? {}));
      await afterChange();
    },
    setLinks: async (patches) => {
      const e = engRef.current;
      if (!e || patches.length === 0) return;
      const nowIso = new Date().toISOString();
      await e.store.mutateMeta<CardLinks>('cardLinks', (cur) => patches.reduce((l, p) => setLink(l, p.id, p.patch, nowIso), cur ?? {}));
      await afterChange();
    },
  }), [engRef, afterChange, change, run, withBillCategory, giveItem]);
}
