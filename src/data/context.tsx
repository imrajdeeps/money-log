import { shortDate } from '../core/format.ts';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { DueItem } from '../core/blocks.ts';
import { addDueItem, dueItemsOf, editDueItem, migrateDue, removeDueItem, setDueItemDone } from '../core/dueItems.ts';
import type { DueInput } from '../core/dueItems.ts';
import { parseAuthHash } from './authlink.ts';
import type { AuthLink } from './authlink.ts';
import type { BackupParse } from './backup.ts';
import { addCategory as addCategoryTo, categoryList, mergeMine, migratePlan, removeCategory as removeCategoryFrom, setBudget } from '../core/categories.ts';
import type { AddResult, CategoryInfo, Mine } from '../core/categories.ts';
import { config } from './config.ts';
import { checkPin, cleanLock, coverAtStart, makeLock, registerFailure, secondsToWait, shouldLock } from './lock.ts';
import { clearLastActive, loadLastActive, saveLastActive } from './lockSeen.ts';
import { enrolBiometric, verifyBiometric } from './biometric.ts';
import { clearLastBackup } from './backupSeen.ts';
import { clearAccountPrefs, reminderPrefs } from './phonePrefs.ts';
import { dismissNotice as dismissNoticeIn, dismissedKeys, enabledKinds, setNoticeKind as setNoticeKindIn, showDismissedAgain } from '../core/notifications.ts';
import type { NoticeKind } from '../core/noticeKinds.ts';
import { chosenFeatures as chosenFeaturesIn, featuresOn, setCheckInDay as setCheckInDayIn, setFeature as setFeatureIn, worthLocked } from '../core/features.ts';
import { accountEntries, applyCheckIn, belowZero, cashMoves, changeAccount, changeBlockedBy, earliestStart, editItem, isWorkedOut, setSettings, settingsOf, startAccounts, startFrom, withStart, workAccounts } from '../core/accounts.ts';
import type { AccountSettings } from '../core/accounts.ts';
import type { AccountsSetup } from './appApi.ts';
import type { Feature } from '../core/features.ts';
import type { SessionInfo } from '../core/signins.ts';
import type { LockConfig, LockTries } from './lock.ts';
import { MAX_ACCOUNT_PHOTOS, MAX_PHOTOS, liveFor, makeReceipt, markDeleted, photoRoom } from '../core/receipts.ts';
import type { Receipt } from '../core/receipts.ts';
import { joinCodeFromHash, makeSettlement, softDeleteSettlement } from '../core/groups.ts';
import { circleCodeFromHash } from '../core/circle.ts';
import type { UdhaarInput } from '../core/udhaar.ts';
import { addWorthItem as addWorthItemTo, checkInWorth as checkInWorthIn, recordWorked, removeWorthItem as removeWorthItemFrom, snapshotWorth, worthItems, worthSummary } from '../core/worth.ts';
import type { AutoLine, WorthInput } from '../core/worth.ts';
import { addUdhaar as addUdhaarTo, editUdhaar as editUdhaarIn, removeUdhaar as removeUdhaarFrom, setUdhaarSettled as setUdhaarSettledIn, udhaarList } from '../core/udhaar.ts';
import type { Group, Invite, Member, NewSettlementInput, Settlement, UsualSplit } from '../core/groups.ts';
import type { GroupKind } from '../core/groupKinds.ts';
import { editEntry, fmtINR, isMine, isoDate, makeEntry, monthOf, parseTs, restoreEntry, softDelete } from '../core/logic.ts';
import type { Entry, Group as Cat, NewEntryInput, Shares } from '../core/logic.ts';
import type { GroupRepeat, NewGroupRepeat } from '../core/groupRepeats.ts';
import { openStore } from './store.ts';
import { publicAppUrl } from './native.ts';
import { addRecurring as addRecurringTo, editRecurring as editRecurringIn, markHandled, mergeRecurring, removeRecurring as removeRecurringFrom, scheduledDate } from '../core/recurring.ts';
import type { RecurInput, Recurring } from '../core/recurring.ts';
import { addGoal as addGoalTo, addNetUpdate as addNetUpdateTo, addTopUp as addTopUpTo, editGoal as editGoalIn, mergeGoals, purgeRemoved, removeGoal as removeGoalFrom, removeNetUpdate as removeNetUpdateFrom, removeTopUp as removeTopUpFrom, editNetUpdate as editNetUpdateIn, restoreNetUpdate as restoreNetUpdateIn } from '../core/goals.ts';
import type { GoalInput, Goals, WorthItem } from '../core/goals.ts';
import { addIncomeCategory as addIncomeCategoryTo, incomeCategories, removeIncomeCategory as removeIncomeCategoryFrom } from '../core/income.ts';
import type { IncomeCatResult } from '../core/income.ts';
import { useCardActions } from './useCardActions.ts';
import { useRenameCategory } from './useRenameCategory.ts';
import { mergeCards, recurCard } from '../core/cards.ts';
import type { Cards } from '../core/cards.ts';
import { restoreLink, restoreLinks, setLink } from '../core/cardLinks.ts';
import type { CardLink, CardLinks, LinkPatch } from '../core/cardLinks.ts';
import { cardView as cardViewOf, keptCopies } from '../core/cardView.ts';
import type { CardsIn } from '../core/accounts.ts';
import { createSync } from './sync.ts';
import type { CardsBlock, GoalsBlock, MineBlock, ProfileBlock, RecurBlock, SyncState } from './sync.ts';
import { migrateLegacy } from './legacy.ts';
import type { AppApi, Engine, SharedGoalsApi, SharedUdhaarApi, ToastAction } from './appApi.ts';
import { clearProfile, loadProfile, setLocalProfile, setProfileSaveListener } from './profile.ts';
import { clearSent } from './calendar.ts';
import { tr } from '../core/i18n.ts';
export type { AppApi } from './appApi.ts';

// A link from a Supabase email brings its answer in the address bar. Read it once, when the page loads, and take it out of
// the address at once so the tokens are not left in the browser history or read again at the next start.
function takeAuthLink(): AuthLink | null {
  if (typeof window === 'undefined') return null;
  const link = parseAuthHash(window.location.hash);
  if (link) {
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* the address bar is only cosmetic */ }
  }
  return link;
}

const startupLink = takeAuthLink();

export const syncEnabled = Boolean(config.supabaseUrl && config.supabaseKey);

const INITIAL: SyncState = { mode: syncEnabled ? 'signedout' : 'local', pending: 0, lastSync: null, error: null, email: null };

const Ctx = createContext<AppApi | null>(null);

export function useApp(): AppApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}

export function AppProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [eng, setEng] = useState<Engine | null>(null);
  const engRef = useRef<Engine | null>(null);
  const [all, setAll] = useState<Entry[]>([]);
  const [mine, setMine] = useState<Mine>({});
  const [recurring, setRecurring] = useState<Recurring>({});
  const [goals, setGoals] = useState<Goals>({});
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [groupRepeats, setGroupRepeats] = useState<GroupRepeat[]>([]);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const meRef = useRef<string | null>(null); // read inside a change (2.3: the accounts are worked out for this account)
  meRef.current = me;
  const [cards, setCards] = useState<Cards>({});
  const [cardLinks, setCardLinks] = useState<CardLinks>({});
  const liveRef = useRef<{ entries: Entry[]; settlements: Settlement[]; cards?: CardsIn }>({ entries: [], settlements: [] }); // set below, once the entries are known
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [lockCfg, setLockCfg] = useState<LockConfig | null>(null);
  const [locked, setLocked] = useState(false);
  const lockRef = useRef<LockConfig | null>(null);
  const hiddenAt = useRef<number | null>(null);
  const [joinCode, setJoinCode] = useState<string | null>(() => joinCodeFromHash(window.location.hash));
  const [circleCode, setCircleCode] = useState<string | null>(() => circleCodeFromHash(window.location.hash));
  const [recovering, setRecovering] = useState(false);
  const [authNotice, setAuthNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const linkHandled = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [toastAction, setToastAction] = useState<ToastAction | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const syncTimer = useRef<number | undefined>(undefined);

  // The profile shown on screen (localStorage) and its copy that syncs (the store) are kept the same: a copy that arrived from the
  // account is shown; a profile saved before it had a copy is given one, to go up on the next sync.
  const reconcileProfile = useCallback(async (store: Engine['store']) => {
    const copy = await store.getMeta<ProfileBlock>('profile');
    const shown = loadProfile();
    if (copy) {
      if (copy.name !== shown.name || copy.whatsapp !== shown.whatsapp) setLocalProfile({ name: copy.name, whatsapp: copy.whatsapp });
    } else if (shown.name || shown.whatsapp) {
      await store.setMeta('profile', { ...shown, t: new Date().toISOString(), dirty: 1 } satisfies ProfileBlock);
    }
  }, []);

  const reload = useCallback(async () => {
    const e = engRef.current;
    if (!e) return;
    const [entries, mn, rcr, gl, g, m, i, st, owner, rc, lk, gr, cd, cl] = await Promise.all([
      e.store.allEntries(),
      e.store.getMeta<MineBlock>('mine'),
      e.store.getMeta<RecurBlock>('recurring'),
      e.store.getMeta<GoalsBlock>('goals'),
      e.store.getMeta<Group[]>('groups'),
      e.store.getMeta<Member[]>('members'),
      e.store.getMeta<Invite[]>('invites'),
      e.store.allSettlements(),
      e.store.getMeta<string>('localOwner'),
      e.store.allReceipts(),
      e.store.getMeta<unknown>('lock'),
      e.store.getMeta<GroupRepeat[]>('groupRepeats'),
      e.store.getMeta<CardsBlock>('cards'),
      e.store.getMeta<CardLinks>('cardLinks'),
    ]);
    await reconcileProfile(e.store);
    const cfg = cleanLock(lk);
    lockRef.current = cfg;
    setLockCfg(cfg);
    setReceipts(rc);
    setAll(entries);
    setGroups(g ?? []);
    setMembers(m ?? []);
    setInvites(i ?? []);
    setGroupRepeats(gr ?? []);
    setSettlements(st);
    setMe(owner ?? null);
    setMine(mn?.items ?? {});
    setRecurring(rcr?.items ?? {});
    setGoals(gl?.items ?? {});
    setCards(cd?.items ?? {});
    setCardLinks(cl ?? {});
  }, [reconcileProfile]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const store = await openStore();
      const sync = createSync({ store, config, onDataChanged: () => { void reload(); } });
      await sync.init();
      if (cancelled) return;
      const e = { store, sync };
      engRef.current = e;
      await migrateLegacy(store, isoDate()).catch(() => undefined); // an old imported plan or due list becomes the app's own, once
      await reload();
      if (lockRef.current) setLocked(coverAtStart(lockRef.current, loadLastActive(), Date.now())); // a PIN is set: the app starts covered, unless it was in use a moment ago
      setEng(e);
      setLoaded(true);
      void navigator.storage?.persist?.().catch(() => undefined); // ask the browser not to clear our data under storage pressure
      void sync.sync();
    })();
    return () => { cancelled = true; };
  }, [reload]);

  // A link from one of Supabase's emails: the reset link, or a link that failed. Used when the page opens with one, and when one
  // is opened in a tab where the app is already running (then only the # part of the address changes and nothing reloads).
  const handleAuthLink = useCallback(async (link: AuthLink) => {
    const e = engRef.current;
    if (!e) return;
    if (link.kind === 'recovery') {
      try {
        await e.sync.signInWithRecovery(link);
        setRecovering(true);
        setAuthNotice(null);
        void e.sync.sync();
      } catch (err) {
        setAuthNotice({ text: err instanceof Error ? err.message : String(err), bad: true });
      }
    } else if (link.kind === 'error') {
      setAuthNotice({ text: link.message, bad: true });
    } else {
      setAuthNotice({ text: tr('That link is not one this app uses. Sign in with your email and password.'), bad: true });
    }
  }, []);

  useEffect(() => {
    if (!eng || !startupLink || linkHandled.current) return;
    linkHandled.current = true;
    void handleAuthLink(startupLink);
  }, [eng, handleAuthLink]);

  // Cover the app again when it was away for the chosen time.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = Date.now();
      else {
        if (shouldLock(lockRef.current, hiddenAt.current, Date.now())) setLocked(true);
        hiddenAt.current = null;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // While the app is open and unlocked, note the time now and then (and when it is left), so a refresh within the chosen time
  // does not ask for the PIN again. The lock screen itself never counts as use.
  useEffect(() => {
    if (!lockCfg || locked) return undefined;
    const note = () => saveLastActive(Date.now());
    note();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') note(); }, 10_000);
    document.addEventListener('visibilitychange', note);
    window.addEventListener('pagehide', note);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', note);
      window.removeEventListener('pagehide', note);
    };
  }, [lockCfg, locked]);

  // A join link opened while the app is already running.
  useEffect(() => {
    const onHash = () => {
      const c = joinCodeFromHash(window.location.hash);
      if (c) setJoinCode(c);
      const cc = circleCodeFromHash(window.location.hash);
      if (cc) setCircleCode(cc);
      const link = takeAuthLink();
      if (link) void handleAuthLink(link);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [handleAuthLink]);

  // Sync when the app comes back to the front and when the network returns.
  useEffect(() => {
    if (!eng) return;
    const go = () => { void eng.sync.sync(); };
    const onVisible = () => { if (document.visibilityState === 'visible') go(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', go);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', go);
    };
  }, [eng]);

  const subscribe = useMemo(() => (cb: () => void) => (eng ? eng.sync.subscribe(cb) : () => undefined), [eng]);
  const getSnapshot = useMemo(() => () => (eng ? eng.sync.getState() : INITIAL), [eng]);
  const sync = useSyncExternalStore(subscribe, getSnapshot);

  // A message stays 3 seconds; one with a button (Undo) stays long enough to reach it.
  const toast = useCallback((msg: string, action?: ToastAction) => {
    setToastMsg(msg);
    setToastAction(action ?? null);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => { setToastMsg(null); setToastAction(null); }, action ? 8000 : 3200);
  }, []);

  const scheduleSync = useCallback(() => {
    window.clearTimeout(syncTimer.current);
    syncTimer.current = window.setTimeout(() => { void engRef.current?.sync.sync(); }, 800);
  }, []);

  const afterChange = useCallback(async () => {
    await engRef.current?.sync.refreshPending();
    await reload();
    scheduleSync();
  }, [reload, scheduleSync]);

  // Saving the profile (on its own screen or when a group remembers the name) also keeps the copy that syncs.
  useEffect(() => setProfileSaveListener((p) => {
    const e = engRef.current;
    if (!e) return;
    void e.store.setMeta('profile', { name: p.name, whatsapp: p.whatsapp, t: new Date().toISOString(), dirty: 1 } satisfies ProfileBlock).then(afterChange);
  }), [afterChange]);

  // What is kept beside a payment about its card, written with the payment.
  const keepLink = useCallback(async (id: string, patch: LinkPatch | undefined) => {
    if (!patch) return;
    const nowIso = new Date().toISOString();
    await engRef.current?.store.mutateMeta<CardLinks>('cardLinks', (cur) => setLink(cur ?? {}, id, patch, nowIso));
  }, []);

  const addEntry = useCallback(async (input: NewEntryInput, id?: string, link?: LinkPatch): Promise<string> => {
    const e = engRef.current;
    if (!e) return '';
    const entry = makeEntry(input, new Date().toISOString(), id);
    await keepLink(entry.id, link);
    await e.store.putEntries([entry]);
    await afterChange();
    return entry.id;
  }, [afterChange, keepLink]);

  // Each change reads and writes inside one storage transaction, so a sync running at the same moment cannot
  // overwrite it with an older copy.
  const updateEntry = useCallback(async (id: string, changes: Partial<NewEntryInput>, link?: LinkPatch) => {
    const e = engRef.current;
    if (!e) return;
    const nowIso = new Date().toISOString();
    await keepLink(id, link);
    await e.store.mutateEntries([id], (cur) => (cur ? editEntry(cur, changes, nowIso) : undefined));
    await afterChange();
  }, [afterChange, keepLink]);

  const removeEntry = useCallback(async (id: string) => {
    const e = engRef.current;
    if (!e) return;
    const nowIso = new Date().toISOString();
    await e.store.mutateEntries([id], (cur) => (cur ? softDelete(cur, nowIso) : undefined));
    // deleting a payment deletes its photos (their files are removed from the cloud on the next sync)
    const photos = (await e.store.allReceipts()).filter((r) => r.entry_id === id && !r.deleted_at).map((r) => r.id);
    await e.store.mutateReceipts(photos, (cur) => (cur ? markDeleted(cur, nowIso) : undefined));
    await e.store.deleteBlobs(photos);
    await afterChange();
  }, [afterChange]);

  const undoEntry = useCallback(async (before: Entry, link?: CardLink | null) => {
    const e = engRef.current;
    if (!e) return;
    const nowIso = new Date().toISOString();
    if (link !== undefined) await e.store.mutateMeta<CardLinks>('cardLinks', (cur) => (cur ? restoreLink(cur, before.id, link ?? undefined, nowIso) : undefined));
    await e.store.mutateEntries([before.id], (cur) => (cur ? restoreEntry(cur, before, nowIso) : undefined));
    await afterChange();
  }, [afterChange]);

  const addSettlement = useCallback(async (input: NewSettlementInput) => {
    const e = engRef.current;
    const owner = await e?.store.getMeta<string>('localOwner');
    if (!e || !owner) return;
    await e.store.putSettlements([makeSettlement(input, owner, new Date().toISOString())]);
    await afterChange();
  }, [afterChange]);

  const removeSettlement = useCallback(async (id: string) => {
    const e = engRef.current;
    if (!e) return;
    const nowIso = new Date().toISOString();
    await e.store.mutateSettlements([id], (cur) => (cur ? softDeleteSettlement(cur, nowIso) : undefined));
    await afterChange();
  }, [afterChange]);

  const clearJoinCode = useCallback(() => {
    setJoinCode(null);
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* the address bar is only cosmetic */ }
  }, []);

  const clearCircleCode = useCallback(() => {
    setCircleCode(null);
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* the address bar is only cosmetic */ }
  }, []);

  const engine = () => {
    const e = engRef.current;
    if (!e) throw new Error(tr('The app is still starting.'));
    return e.sync;
  };
  const createGroup = useCallback((name: string, kind: GroupKind, displayName: string) => engine().createGroup(name, kind, displayName), []);
  const joinGroup = useCallback(async (code: string, displayName: string) => { const id = await engine().joinGroup(code, displayName); clearJoinCode(); return id; }, [clearJoinCode]);
  const resetInvite = useCallback((groupId: string) => engine().resetInvite(groupId), []);
  const leaveGroup = useCallback(async (groupId: string) => { await engine().leaveGroup(groupId); }, []);
  const removeMember = useCallback(async (groupId: string, userId: string) => { await engine().removeMember(groupId, userId); }, []);
  const makeAdmin = useCallback(async (groupId: string, userId: string) => { await engine().makeAdmin(groupId, userId); }, []);
  const revokeAdmin = useCallback(async (groupId: string, userId: string) => { await engine().revokeAdmin(groupId, userId); }, []);
  const makePrimaryAdmin = useCallback(async (groupId: string, userId: string) => { await engine().makePrimaryAdmin(groupId, userId); }, []);
  const claimPrimaryAdmin = useCallback(async (groupId: string) => { await engine().claimPrimaryAdmin(groupId); }, []);
  const circle = useCallback(() => engine().fetchCircle(), []);
  const newCircleCode = useCallback(() => engine().newCircleCode(), []);
  const joinCircle = useCallback(async (code: string) => { const name = await engine().joinCircle(code); clearCircleCode(); return name; }, [clearCircleCode]);
  const sharedGoals = useMemo<SharedGoalsApi>(() => ({
    load: () => engine().sharedGoals.load(),
    create: async (name, target, date, displayName, invite) => engine().sharedGoals.create(name, target, date, displayName, invite),
    edit: async (goal, name, target, date) => { await engine().sharedGoals.edit(goal, name, target, date); },
    invite: async (goal, userId) => { await engine().sharedGoals.invite(goal, userId); },
    answer: async (goal, accept, displayName) => { await engine().sharedGoals.answer(goal, accept, displayName); },
    leave: async (goal) => { await engine().sharedGoals.leave(goal); },
    removePerson: async (goal, userId) => { await engine().sharedGoals.removePerson(goal, userId); },
    remove: async (goal) => { await engine().sharedGoals.remove(goal); },
    addTopUp: async (goal, amount, date) => { await engine().sharedGoals.addTopUp(goal, amount, date); },
    removeTopUp: async (goal, id) => { await engine().sharedGoals.removeTopUp(goal, id); },
  }), []);
  const sharedUdhaar = useMemo<SharedUdhaarApi>(() => ({
    load: () => engine().sharedUdhaar.load(),
    share: async (p) => { await engine().sharedUdhaar.share(p); },
    answer: async (id, accept) => { await engine().sharedUdhaar.answer(id, accept); },
    settle: async (id, settled) => { await engine().sharedUdhaar.settle(id, settled); },
    remove: async (id) => { await engine().sharedUdhaar.remove(id); },
  }), []);
  const removeFromCircle = useCallback(async (userId: string) => { await engine().removeFromCircle(userId); }, []);
  const setDisplayName = useCallback(async (groupId: string, name: string) => { await engine().setDisplayName(groupId, name); }, []);
  const setTripDates = useCallback(async (groupId: string, starts: string | null, ends: string | null) => { await engine().setTripDates(groupId, starts, ends); }, []);
  const setGroupClosed = useCallback(async (groupId: string, closed: boolean) => { await engine().setGroupClosed(groupId, closed); }, []);
  const setUsualSplit = useCallback(async (groupId: string, split: UsualSplit | null) => { await engine().setUsualSplit(groupId, split); }, []);
  const setGroupSimplify = useCallback(async (groupId: string, on: boolean) => { await engine().setGroupSimplify(groupId, on); }, []);
  const addGroupRepeat = useCallback(async (r: NewGroupRepeat) => { await engine().addGroupRepeat(r); }, []);
  const logGroupRepeat = useCallback(async (id: string, month: string, entryId: string) => { await engine().logGroupRepeat(id, month, entryId); }, []);
  const skipGroupRepeat = useCallback(async (id: string, month: string) => { await engine().skipGroupRepeat(id, month); }, []);
  const editGroupRepeat = useCallback(async (id: string, amount: number, day: number, shares: Shares) => { await engine().editGroupRepeat(id, amount, day, shares); }, []);
  const stopGroupRepeat = useCallback(async (id: string) => { await engine().stopGroupRepeat(id); }, []);

  const addReceipts = useCallback(async (entryId: string, pictures: Blob[]) => {
    const e = engRef.current;
    const owner = await e?.store.getMeta<string>('localOwner');
    if (!e) return;
    if (!owner) throw new Error(tr('Sign in to attach receipt photos.'));
    const all = await e.store.allReceipts();
    if (liveFor(all, entryId).length + pictures.length > MAX_PHOTOS) throw new Error(tr('A payment can carry {0} photos.', MAX_PHOTOS));
    if (pictures.length > photoRoom(all, owner)) throw new Error(tr('An account can keep {0} photos. Delete some old ones to add more.', MAX_ACCOUNT_PHOTOS));
    const nowIso = new Date().toISOString();
    for (const blob of pictures) {
      const r = makeReceipt(entryId, owner, blob.size, nowIso);
      await e.store.putBlob(r.id, blob);
      await e.store.putReceipts([r]);
    }
    await afterChange();
  }, [afterChange]);

  const removeReceipt = useCallback(async (id: string) => {
    const e = engRef.current;
    if (!e) return;
    const nowIso = new Date().toISOString();
    await e.store.mutateReceipts([id], (cur) => (cur ? markDeleted(cur, nowIso) : undefined));
    await e.store.deleteBlobs([id]);
    await afterChange();
  }, [afterChange]);

  const receiptBlob = useCallback((r: Receipt) => engine().receiptBlob(r), []);
  const fetchHistory = useCallback((entryId: string) => engine().fetchHistory(entryId), []);
  const loadSessions = useCallback(() => engine().fetchSessions(), []);
  const loadSignInLog = useCallback((limit?: number) => engine().fetchSignInLog(limit), []);

  const setPin = useCallback(async (pin: string, timeoutSec: number) => {
    const e = engRef.current;
    if (!e) return;
    await e.store.setMeta('lock', await makeLock(pin, timeoutSec));
    await e.store.setMeta('lockTries', { fails: 0, until: 0 } satisfies LockTries);
    await reload();
  }, [reload]);

  // The PIN is checked the same careful way as at the lock screen: after several wrong tries it makes you wait.
  const checkCurrent = useCallback(async (pin: string): Promise<string | null> => {
    const e = engRef.current;
    const cfg = lockRef.current;
    if (!e || !cfg) return tr('No PIN is set.');
    const tries = (await e.store.getMeta<LockTries>('lockTries')) ?? { fails: 0, until: 0 };
    const wait = secondsToWait(tries, Date.now());
    if (wait > 0) return tr('Too many wrong tries. Wait {0} seconds.', wait);
    if (await checkPin(cfg, pin)) { await e.store.setMeta('lockTries', { fails: 0, until: 0 }); return null; }
    await e.store.setMeta('lockTries', registerFailure(tries, Date.now()));
    return tr('That PIN is not right.');
  }, []);

  const updateLock = useCallback(async (currentPin: string, change: 'remove' | { pin?: string; timeoutSec?: number }): Promise<string | null> => {
    const e = engRef.current;
    const cfg = lockRef.current;
    if (!e || !cfg) return tr('No PIN is set.');
    const bad = await checkCurrent(currentPin);
    if (bad) return bad;
    if (change === 'remove') await e.store.delMeta('lock');
    else if (change.pin) await e.store.setMeta('lock', { ...await makeLock(change.pin, change.timeoutSec ?? cfg.timeoutSec), bio: cfg.bio }); // a new PIN keeps the fingerprint (2.5)
    else await e.store.setMeta('lock', { ...cfg, timeoutSec: change.timeoutSec ?? cfg.timeoutSec });
    await reload();
    return null;
  }, [checkCurrent, reload]);

  const unlock = useCallback(async (pin: string): Promise<{ ok: true } | { ok: false; waitSec: number }> => {
    const e = engRef.current;
    if (!e) return { ok: false, waitSec: 0 };
    const tries = (await e.store.getMeta<LockTries>('lockTries')) ?? { fails: 0, until: 0 };
    const wait = secondsToWait(tries, Date.now());
    if (wait > 0) return { ok: false, waitSec: wait };
    const cfg = lockRef.current;
    if (!cfg || (await checkPin(cfg, pin))) {
      await e.store.setMeta('lockTries', { fails: 0, until: 0 });
      // A PIN set before 1.23 does not know its length yet: remember it now, so the lock screen can submit by itself next time.
      if (cfg && cfg.len === undefined) { await e.store.setMeta('lock', { ...cfg, len: pin.length }); await reload(); }
      saveLastActive(Date.now());
      setLocked(false);
      return { ok: true };
    }
    const next = registerFailure(tries, Date.now());
    await e.store.setMeta('lockTries', next);
    return { ok: false, waitSec: secondsToWait(next, Date.now()) };
  }, [reload]);

  // 2.5: the phone's fingerprint or face, as well as the PIN. Turning it on asks the phone once; turning it off forgets the passkey's id.
  // Turning it on asks for the PIN first, as every other change to the lock does: whoever holds the unlocked phone cannot add it by themselves.
  const setBiometric = useCallback(async (on: boolean, pin = ''): Promise<string | null> => {
    const e = engRef.current;
    const cfg = lockRef.current;
    if (!e || !cfg) return tr('Turn on the PIN first.');
    if (!on) { const rest = { ...cfg }; delete rest.bio; await e.store.setMeta('lock', rest); await reload(); return null; }
    const bad = await checkCurrent(pin);
    if (bad) return bad;
    const id = await enrolBiometric();
    hiddenAt.current = null; // the phone's own prompt can hide the page for a moment: that is not leaving the app
    if (!id) return tr('The phone did not set it up. Try again, or keep using the PIN.');
    await e.store.setMeta('lock', { ...cfg, bio: id });
    await reload();
    return null;
  }, [reload, checkCurrent]);
  const unlockBiometric = useCallback(async (): Promise<boolean> => {
    const e = engRef.current;
    const id = lockRef.current?.bio;
    if (!e || !id || !(await verifyBiometric(id))) return false;
    hiddenAt.current = null; // the phone's prompt hid the page for a moment: not a reason to lock again
    await e.store.setMeta('lockTries', { fails: 0, until: 0 }); // the phone verified its owner: the wrong PIN tries start again
    saveLastActive(Date.now());
    setLocked(false);
    return true;
  }, []);

  // Changes to the categories and budgets are read-modify-write on the stored map, so two quick taps never lose one.
  const changeMine = useCallback(async (f: (m: Mine, list: CategoryInfo[], nowIso: string) => Mine) => {
    const e = engRef.current;
    if (!e) return;
    const nowIso = new Date().toISOString();
    await e.store.mutateMeta<MineBlock>('mine', (cur) => {
      const before = cur?.items ?? {};
      const next = f(before, categoryList(before), nowIso);
      return next === before ? undefined : { items: next, dirty: 1 };
    });
    await afterChange();
  }, [afterChange]);

  const addCategory = useCallback(async (name: string, group: Cat): Promise<AddResult> => {
    let result: AddResult = { ok: false, error: tr('The app is still starting.') };
    await changeMine((m, list, nowIso) => {
      result = addCategoryTo(m, list, name, group, nowIso);
      return result.ok ? result.mine : m;
    });
    return result;
  }, [changeMine]);

  const removeCategory = useCallback((name: string) => changeMine((m, list, nowIso) => {
    const info = list.find((c) => c.name === name);
    return info ? removeCategoryFrom(m, info, nowIso) : m;
  }), [changeMine]);

  const saveBudgets = useCallback((budgets: { name: string; amount: number }[]) => changeMine((m, list, nowIso) => {
    let next = m;
    for (const b of budgets) {
      const info = list.find((c) => c.name === b.name);
      if (info) next = setBudget(next, info, b.amount, nowIso);
    }
    return next;
  }), [changeMine]);

  // Same read-modify-write as the categories: two quick taps never lose one.
  const changeRecurring = useCallback(async (f: (items: Recurring, nowIso: string) => Recurring) => {
    const e = engRef.current;
    if (!e) return;
    const nowIso = new Date().toISOString();
    await e.store.mutateMeta<RecurBlock>('recurring', (cur) => {
      const before = cur?.items ?? {};
      const next = f(before, nowIso);
      return next === before ? undefined : { items: next, dirty: 1 };
    });
    await afterChange();
  }, [afterChange]);

  const addRecurring = useCallback(async (i: RecurInput, loggedMonth?: string, id?: string): Promise<string | null> => {
    let error: string | null = null;
    await changeRecurring((items, nowIso) => {
      const r = addRecurringTo(items, i, nowIso, id, loggedMonth);
      if (!r.ok) { error = r.error; return items; }
      return r.items;
    });
    return error;
  }, [changeRecurring]);

  const editRecurring = useCallback(async (id: string, i: RecurInput): Promise<string | null> => {
    let error: string | null = null;
    await changeRecurring((items, nowIso) => {
      const r = editRecurringIn(items, id, i, nowIso);
      if (!r.ok) { error = r.error; return items; }
      return r.items;
    });
    return error;
  }, [changeRecurring]);

  // Goals and their top-ups: the same read-modify-write, so two quick taps never lose one.
  const changeGoals = useCallback(async (f: (items: Goals, nowIso: string) => Goals) => {
    const e = engRef.current;
    if (!e) return;
    const nowIso = new Date().toISOString();
    await e.store.mutateMeta<GoalsBlock>('goals', (cur) => {
      const before = cur?.items ?? {};
      const next = f(before, nowIso);
      return next === before ? undefined : { items: purgeRemoved(next, nowIso), dirty: 1 }; // old removals are cleared whenever something changes
    });
    await afterChange();
  }, [afterChange]);

  const runGoals = useCallback(async (f: (items: Goals, nowIso: string) => { ok: true; items: Goals } | { ok: false; error: string }): Promise<string | null> => {
    let error: string | null = null;
    await changeGoals((items, nowIso) => {
      const r = f(items, nowIso);
      if (!r.ok) { error = r.error; return items; }
      return r.items;
    });
    return error;
  }, [changeGoals]);

  // 2.3: the accounts worked out now from what moves them: the latest payments, settle-ups and Udhaar (read from refs inside a change).
  const workedOf = (items: Goals) => {
    const l = liveRef.current;
    return workAccounts(items, l.entries, meRef.current, isoDate(), cashMoves(l.settlements, items, meRef.current), l.cards);
  };
  // net worth items: every change also writes today's snapshot (the same line as the typed updates), unless nothing is left to add up.
  // With accounts, the snapshot uses their worked-out figures.
  const withSnapshot = (items: Goals, auto: readonly AutoLine[], nowIso: string): Goals => {
    const today = isoDate();
    const l = worthItems(items, today);
    if (l.assets.length + l.debts.length === 0) return items;
    const worked = isWorkedOut(items) ? workedOf(items) : undefined;
    return snapshotWorth(items, worthSummary(items, today, auto, worked).net, today, nowIso);
  };
  type GoalsResult = { ok: true; items: Goals } | { ok: false; error: string };
  // 2.4.1: a newer version keeps net worth now (worthLocked): this device changes nothing in it.
  const readOnly = (items: Goals): GoalsResult | null => (worthLocked(items) ? { ok: false, error: tr('Update Hisaab on this device: here your net worth can be read, not changed.') } : null);
  // 2.4.1: a change that would change the figure of an account below zero is refused; before, the account was set to 0.
  const refuseBelowZero = (items: Goals, out: Goals, except: ReadonlySet<string> = new Set()): GoalsResult | null => {
    const b = changeBlockedBy(items, workedOf(items), workedOf(out), except);
    return b ? { ok: false, error: tr('{0} works out below zero ({1}): a payment or money received is missing. Confirm what it holds today first.', b.name, `−${fmtINR(-b.value)}`) } : null;
  };
  const setUpAccounts = useCallback((setup: AccountsSetup, auto: readonly AutoLine[]) => runGoals((items, nowIso) => {
    let out = items;
    for (const [id, s] of Object.entries(setup.settings)) out = setSettings(out, id, s, nowIso);
    out = startAccounts(out, setup.figures, isoDate(), nowIso);
    return readOnly(items) ?? refuseBelowZero(items, out, new Set(Object.keys(setup.figures))) ?? { ok: true, items: withSnapshot(out, auto, nowIso) };
  }), [runGoals]);
  // Every account confirmed at today's worked-out figure, so a new routing (a debit card moved to another bank) does not reach back. Not while
  // an account is below zero: its figure cannot be confirmed, and a moved card would change it.
  const confirmAccounts = useCallback(() => runGoals((items, nowIso) => {
    const low = [...belowZero(items, workedOf(items))].map((id) => (items[id] as WorthItem).n);
    if (low.length > 0) return readOnly(items) ?? { ok: false, error: tr('Below zero: {0}. Confirm what it holds today first, then move the card.', low.join(', ')) };
    const first = Object.values(items).find((i) => i.k === 'w' && !i.x && settingsOf(i));
    return readOnly(items) ?? { ok: true, items: first?.k === 'w' ? changeAccount(items, first.id, settingsOf(first), workedOf(items), isoDate(), nowIso) : items };
  }), [runGoals]);
  const setAccount = useCallback((id: string, settings: AccountSettings | null, auto: readonly AutoLine[]) => runGoals((items, nowIso) => {
    const out = changeAccount(items, id, settings, workedOf(items), isoDate(), nowIso);
    return readOnly(items) ?? refuseBelowZero(items, out) ?? { ok: true, items: withSnapshot(out, auto, nowIso) };
  }), [runGoals]);
  // 2.4.1: count an account's payments from the start of a day, holding `opening` then.
  const startAccount = useCallback((id: string, day: string, opening: number, auto: readonly AutoLine[]) => runGoals((items, nowIso) => {
    const lock = readOnly(items);
    if (lock) return lock;
    const limit = earliestStart(items);
    if (limit !== null && day < limit) return { ok: false, error: tr('Not before {0}: what moves your accounts changed that day, so earlier payments may be counted in another account.', shortDate(limit)) };
    const before = workedOf(items)[id]?.value ?? 0;
    const value = workedOf(withStart(items, id, day, opening))[id]?.value ?? 0;
    if (value < 0) return { ok: false, error: tr('That makes it {0} today, below zero: a payment or money received is missing, or the figure is wrong.', `−${fmtINR(-value)}`) };
    const out = startFrom(items, id, day, opening, value - before, isoDate(), nowIso);
    if (out === items) return { ok: false, error: tr('Choose a day up to today and an amount with at most two decimals.') };
    return refuseBelowZero(items, out, new Set([id])) ?? { ok: true, items: withSnapshot(out, auto, nowIso) };
  }), [runGoals]);
  const checkInAccounts = useCallback((answers: Readonly<Record<string, number>>, auto: readonly AutoLine[]) =>
    runGoals((items, nowIso) => readOnly(items) ?? { ok: true, items: withSnapshot(applyCheckIn(items, answers, workedOf(items), isoDate(), nowIso), auto, nowIso) }), [runGoals]);
  const setCheckInDay = useCallback((day: number) => changeGoals((items, nowIso) => setCheckInDayIn(items, day, nowIso)), [changeGoals]);
  const recordNetWorth = useCallback((net: number) => changeGoals((items, nowIso) => (worthLocked(items) ? items : recordWorked(items, net, isoDate(), nowIso))), [changeGoals]);
  const addWorthItem = useCallback((i: WorthInput, auto: readonly AutoLine[]) => runGoals((items, nowIso) => {
    const r = addWorthItemTo(items, i, isoDate(), nowIso);
    return readOnly(items) ?? (r.ok ? { ok: true, items: withSnapshot(r.items, auto, nowIso) } : r);
  }), [runGoals]);
  const editWorthItem = useCallback((id: string, i: WorthInput, auto: readonly AutoLine[]) => runGoals((items, nowIso) => {
    const r = editItem(items, id, i, isoDate(), nowIso);
    return readOnly(items) ?? (r.ok ? refuseBelowZero(items, r.items, new Set([id])) ?? { ok: true, items: withSnapshot(r.items, auto, nowIso) } : r); // its own figure put right on purpose
  }), [runGoals]);
  const checkInWorth = useCallback((values: Readonly<Record<string, number>>, auto: readonly AutoLine[]) =>
    runGoals((items, nowIso) => readOnly(items) ?? { ok: true, items: withSnapshot(checkInWorthIn(items, values, isoDate(), nowIso), auto, nowIso) }), [runGoals]);
  const removeWorthItem = useCallback((id: string, auto: readonly AutoLine[]) => runGoals((items, nowIso) => {
    // the other accounts are confirmed first, so payments it took do not move onto them back to their own day (as with Keep it by hand)
    const confirmed = isWorkedOut(items) ? changeAccount(items, id, null, workedOf(items), isoDate(), nowIso) : items;
    const out = removeWorthItemFrom(confirmed, id, nowIso);
    return readOnly(items) ?? refuseBelowZero(items, out, new Set([id])) ?? { ok: true, items: withSnapshot(out, auto, nowIso) };
  }), [runGoals]);
  const addUdhaar = useCallback((i: UdhaarInput) => runGoals((items, nowIso) => addUdhaarTo(items, i, isoDate(), nowIso)), [runGoals]);
  const editUdhaar = useCallback((id: string, i: UdhaarInput) => runGoals((items, nowIso) => editUdhaarIn(items, id, i, isoDate(), nowIso)), [runGoals]);
  const setUdhaarSettled = useCallback((id: string, settled: boolean) => changeGoals((items, nowIso) => setUdhaarSettledIn(items, id, settled, nowIso)), [changeGoals]);
  const removeUdhaar = useCallback((id: string) => changeGoals((items, nowIso) => removeUdhaarFrom(items, id, nowIso)), [changeGoals]);
  const udhaar = useMemo(() => udhaarList(goals), [goals]);
  const addGoal = useCallback((i: GoalInput) => runGoals((items, nowIso) => addGoalTo(items, i, isoDate(), nowIso)), [runGoals]);
  const editGoal = useCallback((id: string, i: GoalInput) => runGoals((items, nowIso) => editGoalIn(items, id, i, nowIso)), [runGoals]);
  const removeGoal = useCallback((id: string) => changeGoals((items, nowIso) => removeGoalFrom(items, id, nowIso)), [changeGoals]);
  const addTopUp = useCallback((goalId: string, amount: number, date: string) => runGoals((items, nowIso) => addTopUpTo(items, goalId, amount, date, isoDate(), nowIso)), [runGoals]);
  const removeTopUp = useCallback((id: string) => changeGoals((items, nowIso) => removeTopUpFrom(items, id, nowIso)), [changeGoals]);
  // Where the account is signed in now, kept fresh for the notification center: when the phone starts signed in, comes back to the
  // front, and every five minutes. Never an error to show: a phone that is offline, signed out, or whose database has no such
  // function yet simply knows nothing (null) and says nothing.
  const refreshSessions = useCallback(async () => {
    const e = engRef.current;
    const mode = e?.sync.getState().mode;
    if (!e || !mode || mode === 'local' || mode === 'signedout') { setSessions(null); return; }
    try { setSessions(await e.sync.fetchSessions()); } catch { /* keep what was known */ }
  }, []);
  const signedInNow = sync.mode !== 'local' && sync.mode !== 'signedout';
  useEffect(() => {
    if (!loaded || !signedInNow) { setSessions(null); return undefined; }
    void refreshSessions();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refreshSessions(); }, 5 * 60_000);
    const onShow = () => { if (document.visibilityState === 'visible') void refreshSessions(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onShow); };
  }, [loaded, signedInNow, refreshSessions]);

  // Notification center: what the person dismissed and which kinds they switched off live in the goals block too.
  const dismissNotice = useCallback((key: string) => changeGoals((items, nowIso) => dismissNoticeIn(items, key, nowIso)), [changeGoals]);
  const setNoticeKind = useCallback((kind: NoticeKind, on: boolean) => changeGoals((items, nowIso) => setNoticeKindIn(items, kind, on, nowIso)), [changeGoals]);
  const showDismissed = useCallback(() => changeGoals((items, nowIso) => showDismissedAgain(items, nowIso)), [changeGoals]);
  const dismissed = useMemo(() => dismissedKeys(goals), [goals]);
  const noticeKinds = useMemo(() => enabledKinds(goals), [goals]);
  // The parts the person turned on (Settings, Features): one item in the goals block, so the choice follows the account (version 2.1).
  const setFeature = useCallback((feature: Feature, on: boolean) => changeGoals((items, nowIso) => setFeatureIn(items, feature, on, nowIso)), [changeGoals]);
  const features = useMemo(() => featuresOn(goals), [goals]);
  const chosenFeatures = useMemo(() => chosenFeaturesIn(goals), [goals]);

  // The person's own income categories, kept in the goals block (kind 'i'): the same read-modify-write.
  const addIncomeCategory = useCallback(async (name: string): Promise<IncomeCatResult> => {
    let result: IncomeCatResult = { ok: false, error: '' };
    await changeGoals((items, nowIso) => {
      result = addIncomeCategoryTo(items, name, nowIso);
      return result.ok ? result.items : items;
    });
    return result;
  }, [changeGoals]);
  const removeIncomeCategory = useCallback((name: string) => changeGoals((items, nowIso) => removeIncomeCategoryFrom(items, name, nowIso)), [changeGoals]);
  const incomeCats = useMemo(() => incomeCategories(goals), [goals]);

  const addNetWorth = useCallback((amount: number, date: string) => runGoals((items, nowIso) => readOnly(items) ?? addNetUpdateTo(items, amount, date, isoDate(), nowIso)), [runGoals]);
  const removeNetWorth = useCallback((id: string) => runGoals((items, nowIso) => readOnly(items) ?? { ok: true, items: removeNetUpdateFrom(items, id, nowIso) }), [runGoals]);
  // the net worth history (version 2.1): change an update, or bring back one just deleted (Undo)
  const editNetWorth = useCallback((id: string, amount: number, date: string) => runGoals((items, nowIso) => readOnly(items) ?? editNetUpdateIn(items, id, amount, date, isoDate(), nowIso)), [runGoals]);
  const restoreNetWorth = useCallback((id: string) => runGoals((items, nowIso) => readOnly(items) ?? { ok: true, items: restoreNetUpdateIn(items, id, nowIso) }), [runGoals]);

  // The due list lives in the goals block (kind 'd'): the same read-modify-write as goals, so two quick taps never lose one.
  const addDue = useCallback((i: DueInput) => runGoals((items, nowIso) => addDueItem(items, i, nowIso)), [runGoals]);
  const editDue = useCallback((id: string, i: DueInput) => runGoals((items, nowIso) => editDueItem(items, id, i, nowIso)), [runGoals]);
  const toggleDone = useCallback((id: string, done: boolean) => changeGoals((items, nowIso) => setDueItemDone(items, id, done, nowIso)), [changeGoals]);
  const removeDue = useCallback((id: string) => changeGoals((items, nowIso) => removeDueItem(items, id, nowIso)), [changeGoals]);

  const removeRecurring = useCallback((id: string) => changeRecurring((items, nowIso) => removeRecurringFrom(items, id, nowIso)), [changeRecurring]);

  // One tap on the Overview: mark this month handled first (so a double tap cannot log twice), then add the payment on its
  // scheduled day. If adding fails, the mark is undone.
  const logRecurring = useCallback(async (id: string, how: 'log' | 'skip') => {
    const e = engRef.current;
    if (!e) return;
    const now = new Date();
    const nowIso = now.toISOString();
    const month = isoDate(now).slice(0, 7);
    const claimed: { item: Recurring[string] | null; before: string } = { item: null, before: '' };
    await e.store.mutateMeta<RecurBlock>('recurring', (cur) => {
      const it = cur?.items[id];
      if (!cur || !it || it.x || it.l >= month) return undefined;
      claimed.item = it;
      claimed.before = it.l;
      return { items: markHandled(cur.items, id, month, nowIso), dirty: 1 };
    });
    const it = claimed.item;
    if (it && how === 'log') {
      try {
        const entry = makeEntry({ date: scheduledDate(it, month), category: it.c, amount: it.a, method: it.m, note: it.n }, nowIso);
        const card = recurCard((await e.store.getMeta<CardsBlock>('cards'))?.items ?? {}, id);
        if (card && it.m === 'Card') await keepLink(entry.id, { card: card.id });
        await e.store.putEntries([entry]);
      } catch (err) {
        await e.store.mutateMeta<RecurBlock>('recurring', (cur) => (cur?.items[id] ? { items: { ...cur.items, [id]: { ...cur.items[id]!, l: claimed.before } }, dirty: 1 } : undefined));
        await afterChange();
        throw err;
      }
    }
    await afterChange();
  }, [afterChange]);

  const restoreBackup = useCallback(async (b: Extract<BackupParse, { ok: true }>) => {
    const e = engRef.current;
    if (!e) return { added: 0, updated: 0 };
    let added = 0;
    let updated = 0;
    const byId = new Map(b.entries.map((x) => [x.id, x]));
    await e.store.mutateEntries([...byId.keys()], (cur, id) => {
      const x = byId.get(id)!;
      if (!cur) { added++; return { ...x, dirty: 1 }; }
      if (parseTs(x.updated_at) > parseTs(cur.updated_at)) { updated++; return { ...x, dirty: 1 }; }
      return undefined;
    });
    // An older backup may still hold the spreadsheet plan and the imported due list: they are brought across like the stored ones.
    if (b.due) await e.store.mutateMeta<GoalsBlock>('goals', (cur) => { const r = migrateDue(b.due, b.dueDone, cur?.items ?? {}); return r.added ? { items: r.items, dirty: 1 } : undefined; });
    if (b.plan) await e.store.mutateMeta<MineBlock>('mine', (cur) => { const r = migratePlan(b.plan, cur?.items ?? {}, monthOf(isoDate())); return r.added ? { items: r.mine, dirty: 1 } : undefined; });
    if (Object.keys(b.categories).length) {
      await e.store.mutateMeta<MineBlock>('mine', (cur) => ({ items: mergeMine(cur?.items ?? {}, b.categories), dirty: 1 }));
    }
    if (Object.keys(b.recurring).length) {
      await e.store.mutateMeta<RecurBlock>('recurring', (cur) => ({ items: mergeRecurring(cur?.items ?? {}, b.recurring), dirty: 1 }));
    }
    if (Object.keys(b.goals).length) {
      await e.store.mutateMeta<GoalsBlock>('goals', (cur) => ({ items: mergeGoals(cur?.items ?? {}, b.goals), dirty: 1 }));
    }
    if (Object.keys(b.cards).length) {
      await e.store.mutateMeta<CardsBlock>('cards', (cur) => ({ items: mergeCards(cur?.items ?? {}, b.cards), dirty: 1 }));
    }
    if (Object.keys(b.cardLinks).length) {
      await e.store.mutateMeta<CardLinks>('cardLinks', (cur) => restoreLinks(cur ?? {}, b.cardLinks));
    }
    await afterChange();
    return { added, updated };
  }, [afterChange]);

  const syncNow = useCallback(() => { void engRef.current?.sync.sync(); }, []);
  const signUp = useCallback(async (email: string, password: string) => {
    const r = await engine().signUp(email, password);
    if (r === 'signed-in') void engRef.current?.sync.sync();
    return r;
  }, []);
  const signInWithPassword = useCallback(async (email: string, password: string) => {
    await engine().signInWithPassword(email, password);
    void engRef.current?.sync.sync();
  }, []);
  const requestPasswordReset = useCallback((email: string) => engine().requestPasswordReset(email, publicAppUrl()), []);
  const dismissAuthNotice = useCallback(() => setAuthNotice(null), []);
  const changePassword = useCallback(async (password: string) => { await engine().changePassword(password); setRecovering(false); }, []);
  const signOutOthers = useCallback(() => engine().signOutOthers(), []);
  const signOutEverywhere = useCallback(() => engine().signOutEverywhere(), []);
  const signOut = useCallback(async () => {
    await engRef.current?.sync.signOut();
    setRecovering(false);
    reminderPrefs.save({ ...reminderPrefs.load(), on: false }); // 2.5.6: no reminders about the account on a phone it left
  }, []);
  const eraseAll = useCallback(async () => {
    await engRef.current?.sync.eraseAll();
    clearProfile(); // the name and the WhatsApp number are on this device too
    clearSent(); // so is the memory of what went into calendar files
    clearLastActive(); // and when the app was last in use
    clearLastBackup(); // and when a backup was last downloaded
    clearAccountPrefs(); // and the account's group switches, kept shares, net worth notes and UPI ids
    await reload();
    setLocked(false); // everything, the PIN included, is gone
  }, [reload]);

  const own = useMemo(() => all.filter((e) => isMine(e, me)), [all, me]);
  const cardActions = useCardActions(engRef, afterChange);
  const renameState = useMemo(() => ({ mine, cards, goals, recurring, entries: all, me }), [mine, cards, goals, recurring, all, me]);
  const { previewRename, renameCategory } = useRenameCategory(engRef, renameState, afterChange);
  const today = isoDate();
  const cardView = useMemo(() => cardViewOf({ cards, links: cardLinks, entries: all, me, today }), [cards, cardLinks, all, me, today]);
  // what a friend added and the person paid by card is kept beside it, so leaving the group does not change what is owed
  useEffect(() => {
    if (cardView.credit) void cardActions.keepCopies(keptCopies({ cards, links: cardLinks, entries: all, me, today }));
  }, [cardView, cardActions, cards, cardLinks, all, me, today]);
  liveRef.current = { entries: accountEntries(own, all.filter((e) => e.group_id && !e.deleted_at), me), settlements, cards: { cards, view: cardView } };
  const categories = useMemo(() => categoryList(mine), [mine]);
  const dueItems = useMemo<DueItem[]>(() => dueItemsOf(goals), [goals]);
  const value = useMemo<AppApi>(() => ({
    ready: loaded,
    storageKind: eng?.store.kind ?? 'memory',
    me, receipts, lock: lockCfg, locked, unlock, setPin, updateLock, setBiometric, unlockBiometric,
    addReceipts, removeReceipt, receiptBlob, fetchHistory, loadSessions, loadSignInLog,
    entries: own.filter((e) => !e.deleted_at),
    allEntries: own,
    groupEntries: all.filter((e) => e.group_id && !e.deleted_at),
    deletedGroupEntries: all.filter((e) => e.group_id && e.deleted_at),
    groups, members, invites, groupRepeats, settlements, joinCode, clearJoinCode,
    dueItems, mine, categories, recurring, addRecurring, editRecurring, removeRecurring, logRecurring,
    goals, addWorthItem, editWorthItem, checkInWorth, removeWorthItem, setUpAccounts, setAccount, startAccount, checkInAccounts, setCheckInDay, recordNetWorth, udhaar, addUdhaar, editUdhaar, setUdhaarSettled, removeUdhaar, addGoal, editGoal, removeGoal, addTopUp, removeTopUp, addNetWorth, removeNetWorth, editNetWorth, restoreNetWorth, incomeCats, addIncomeCategory, removeIncomeCategory, dismissNotice, setNoticeKind, showDismissed, dismissed, noticeKinds, features, chosenFeatures, setFeature, sessions,
    cards, cardLinks, cardView, cardActions, confirmAccounts,
    sync,
    syncEnabled,
    toastMsg,
    toastAction,
    toast,
    addEntry, updateEntry, removeEntry, undoEntry, addDue, editDue, toggleDone, removeDue, restoreBackup, addCategory, removeCategory, previewRename, renameCategory, saveBudgets,
    addSettlement, removeSettlement, createGroup, joinGroup, resetInvite, leaveGroup, removeMember, makeAdmin, revokeAdmin, makePrimaryAdmin, claimPrimaryAdmin, circle, newCircleCode, joinCircle, removeFromCircle, sharedGoals, sharedUdhaar, circleCode, clearCircleCode, setDisplayName, setTripDates, setGroupClosed, setUsualSplit, setGroupSimplify, addGroupRepeat, logGroupRepeat, skipGroupRepeat, editGroupRepeat, stopGroupRepeat,
    syncNow, signUp, signInWithPassword, requestPasswordReset, recovering, authNotice, dismissAuthNotice, changePassword, signOutOthers, signOutEverywhere, signOut, eraseAll,
  }), [previewRename, renameCategory, cards, cardLinks, cardView, cardActions, confirmAccounts, loaded, eng, all, own, me, receipts, lockCfg, locked, unlock, setPin, updateLock, setBiometric, unlockBiometric, addReceipts, removeReceipt, receiptBlob, fetchHistory, loadSessions, loadSignInLog, groups, members, invites, groupRepeats, settlements, joinCode, clearJoinCode, dueItems, mine, categories, recurring, addRecurring, editRecurring, removeRecurring, logRecurring, goals, addWorthItem, editWorthItem, checkInWorth, removeWorthItem, setUpAccounts, setAccount, startAccount, checkInAccounts, setCheckInDay, recordNetWorth, udhaar, addUdhaar, editUdhaar, setUdhaarSettled, removeUdhaar, addGoal, editGoal, removeGoal, addTopUp, removeTopUp, addNetWorth, removeNetWorth, editNetWorth, restoreNetWorth, incomeCats, addIncomeCategory, removeIncomeCategory, dismissNotice, setNoticeKind, showDismissed, dismissed, noticeKinds, features, chosenFeatures, setFeature, sessions, sync, toastMsg, toastAction, toast, addEntry, updateEntry, removeEntry, undoEntry, addDue, editDue, toggleDone, removeDue, restoreBackup, addCategory, removeCategory, saveBudgets, addSettlement, removeSettlement, createGroup, joinGroup, resetInvite, leaveGroup, removeMember, makeAdmin, revokeAdmin, makePrimaryAdmin, claimPrimaryAdmin, circle, newCircleCode, joinCircle, removeFromCircle, sharedGoals, sharedUdhaar, circleCode, clearCircleCode, setDisplayName, setTripDates, setGroupClosed, setUsualSplit, setGroupSimplify, addGroupRepeat, logGroupRepeat, skipGroupRepeat, editGroupRepeat, stopGroupRepeat, syncNow, signUp, signInWithPassword, requestPasswordReset, recovering, authNotice, dismissAuthNotice, changePassword, signOutOthers, signOutEverywhere, signOut, eraseAll]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
