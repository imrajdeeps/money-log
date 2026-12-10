import type { Cards } from '../core/cards.ts';
import type { CardLink, CardLinks, LinkPatch } from '../core/cardLinks.ts';
import type { CardView } from '../core/cardView.ts';
import type { CardActions } from './useCardActions.ts';
import type { DueItem } from '../core/blocks.ts';
import type { DueInput } from '../core/dueItems.ts';
import type { NoticeKind } from '../core/noticeKinds.ts';
import type { Feature } from '../core/featureKinds.ts';
import type { SessionInfo, SignInEvent } from '../core/signins.ts';
import type { BackupParse } from './backup.ts';
import type { AddResult, CategoryInfo, Mine } from '../core/categories.ts';
import type { RenamePlan, RenameReady } from '../core/renameCategory.ts';
import type { HistoryRow } from '../core/history.ts';
import type { LockConfig } from './lock.ts';
import type { Receipt } from '../core/receipts.ts';
import type { Group, Invite, Member, NewSettlementInput, Settlement, UsualSplit } from '../core/groups.ts';
import type { GroupKind } from '../core/groupKinds.ts';
import type { CircleMember } from '../core/circle.ts';
import type { SharedGoal } from '../core/sharedGoals.ts';
import type { SharedUdhaar } from '../core/sharedUdhaar.ts';
import type { UdhaarItem } from '../core/goals.ts';
import type { UdhaarInput } from '../core/udhaar.ts';
import type { AutoLine, WorthInput } from '../core/worth.ts';

// Shared goals live on the server: each call asks it and throws when offline (or when the database has no 1.29 yet).
export interface SharedGoalsApi {
  load: () => Promise<SharedGoal[]>;
  create: (name: string, target: number, date: string, displayName: string, invite: string[]) => Promise<string>;
  edit: (goal: string, name: string, target: number, date: string) => Promise<void>; // the creator
  invite: (goal: string, userId: string) => Promise<void>; // the creator, someone in the Circle
  answer: (goal: string, accept: boolean, displayName: string) => Promise<void>;
  leave: (goal: string) => Promise<void>;
  removePerson: (goal: string, userId: string) => Promise<void>; // the creator
  remove: (goal: string) => Promise<void>; // the creator deletes the goal for everyone
  addTopUp: (goal: string, amount: number, date: string) => Promise<void>;
  removeTopUp: (goal: string, id: string) => Promise<void>; // your own
}
// Shared udhaar (version 2.0) lives on the server too: each call asks it and throws when offline (or before the 2.0 SQL is run).
export interface SharedUdhaarInput { other: string; way: 'gave' | 'took'; amount: number; date: string; note: string; myName: string; theirName: string }
export interface SharedUdhaarApi {
  load: () => Promise<SharedUdhaar[]>;
  share: (p: SharedUdhaarInput) => Promise<void>; // with someone in your Circle; it waits for their answer
  answer: (id: string, accept: boolean) => Promise<void>; // the other person
  settle: (id: string, settled: boolean) => Promise<void>; // either of the two, once accepted
  remove: (id: string) => Promise<void>; // the writer, unless accepted and still open
}

import type { Entry, Group as Cat, NewEntryInput, Shares } from '../core/logic.ts';
import type { GroupRepeat, NewGroupRepeat } from '../core/groupRepeats.ts';
import type { AccountSettings } from '../core/accounts.ts';

/** 2.3: the one-time set-up: each account's settings and what it holds today. */
export interface AccountsSetup { settings: Readonly<Record<string, AccountSettings>>; figures: Readonly<Record<string, number>> }
import type { Store } from './store.ts';
import type { GoalInput, Goals } from '../core/goals.ts';
import type { IncomeCatResult } from '../core/income.ts';
import type { RecurInput, Recurring } from '../core/recurring.ts';
import type { Sync, SyncState } from './sync.ts';

export interface Engine { store: Store; sync: Sync }

/** A button that comes with a message: what it says and what it does. */
export interface ToastAction { label: string; run: () => void | Promise<void> }

export interface AppApi {
  cards: Cards; // 2.4: the cards, what is kept beside each payment, and what they make of the payments
  cardLinks: CardLinks;
  cardView: CardView;
  cardActions: CardActions;
  confirmAccounts: () => Promise<string | null>; // refused while an account is below zero
  ready: boolean;
  storageKind: Store['kind'];
  me: string | null; // this device's account id once it has signed in
  receipts: Receipt[]; // every photo record this device holds, mine and other people's, deleted ones included
  lock: LockConfig | null; // the PIN lock, when one is set
  locked: boolean;
  unlock: (pin: string) => Promise<{ ok: true } | { ok: false; waitSec: number }>;
  setPin: (pin: string, timeoutSec: number) => Promise<void>;
  setBiometric: (on: boolean, pin?: string) => Promise<string | null>; // 2.5: unlock with the phone's fingerprint or face too; on asks for the PIN
  unlockBiometric: () => Promise<boolean>; // true when the phone verified its owner and the app unlocked
  // Changes or removes the lock; the current PIN is needed. Returns an error text, or null when it worked.
  updateLock: (currentPin: string, change: 'remove' | { pin?: string; timeoutSec?: number }) => Promise<string | null>;
  addReceipts: (entryId: string, pictures: Blob[]) => Promise<void>;
  removeReceipt: (id: string) => Promise<void>;
  receiptBlob: (r: Receipt) => Promise<Blob>;
  fetchHistory: (entryId: string) => Promise<HistoryRow[]>;
  loadSessions: () => Promise<SessionInfo[]>; // where the account is signed in now (throws when offline or the database has no such function yet)
  loadSignInLog: (limit?: number) => Promise<SignInEvent[]>; // what happened to the account, newest first
  entries: Entry[]; // this account's own payments, not deleted (shared ones included, at their full amount)
  allEntries: Entry[]; // this account's own payments including deleted ones, for backups
  groupEntries: Entry[]; // every live shared expense this device holds, whoever made it
  deletedGroupEntries: Entry[]; // the deleted ones, to tell a share added by hand of one that is gone
  groups: Group[];
  members: Member[];
  groupRepeats: GroupRepeat[]; // 2.2: the repeats of every group this account is in, stopped ones included (for the notes)
  invites: Invite[]; // the join codes of the groups this account administers
  settlements: Settlement[];
  joinCode: string | null; // a code that arrived in the link, waiting for the person to confirm
  clearJoinCode: () => void;
  dueItems: DueItem[]; // the due list: payments and to-dos made in the app, removed ones left out (the key is the item's id)
  mine: Mine; // the categories and budgets set in the app
  recurring: Recurring; // payments that repeat every month, removed ones included
  addRecurring: (i: RecurInput, loggedMonth?: string, id?: string) => Promise<string | null>; // null when it worked, else what to tell the person
  editRecurring: (id: string, i: RecurInput) => Promise<string | null>;
  removeRecurring: (id: string) => Promise<void>;
  logRecurring: (id: string, how: 'log' | 'skip') => Promise<void>;
  goals: Goals; // goals and their top-ups, removed ones included
  // net worth items (version 1.33): each change also writes today's snapshot into the history; `auto` is the automatic lines in force
  addWorthItem: (i: WorthInput, auto: readonly AutoLine[]) => Promise<string | null>;
  editWorthItem: (id: string, i: WorthInput, auto: readonly AutoLine[]) => Promise<string | null>;
  checkInWorth: (values: Readonly<Record<string, number>>, auto: readonly AutoLine[]) => Promise<string | null>;
  removeWorthItem: (id: string, auto: readonly AutoLine[]) => Promise<string | null>;
  // 2.3: net worth worked out from accounts (the payments, settle-ups and Udhaar that move them are the app's own).
  // each answers null when it worked, else what to tell the person (2.4.1: an account below zero, or a newer version keeps net worth)
  setUpAccounts: (setup: AccountsSetup, auto: readonly AutoLine[]) => Promise<string | null>;
  setAccount: (id: string, settings: AccountSettings | null, auto: readonly AutoLine[]) => Promise<string | null>; // from today on; null: kept by hand again
  startAccount: (id: string, day: string, opening: number, auto: readonly AutoLine[]) => Promise<string | null>; // 2.4.1: count its payments from the start of a day
  checkInAccounts: (answers: Readonly<Record<string, number>>, auto: readonly AutoLine[]) => Promise<string | null>; // only the accounts answered are confirmed
  setCheckInDay: (day: number) => Promise<void>;
  recordNetWorth: (net: number) => Promise<void>; // today's point in the history, when the worked-out figure moved
  udhaar: UdhaarItem[]; // money lent or borrowed, open ones first
  addUdhaar: (i: UdhaarInput) => Promise<string | null>; // null when it worked, else what to tell the person
  editUdhaar: (id: string, i: UdhaarInput) => Promise<string | null>;
  setUdhaarSettled: (id: string, settled: boolean) => Promise<void>;
  removeUdhaar: (id: string) => Promise<void>;
  addGoal: (i: GoalInput) => Promise<string | null>; // null when it worked, else what to tell the person
  editGoal: (id: string, i: GoalInput) => Promise<string | null>;
  removeGoal: (id: string) => Promise<void>;
  addTopUp: (goalId: string, amount: number, date: string) => Promise<string | null>;
  removeTopUp: (id: string) => Promise<void>;
  addNetWorth: (amount: number, date: string) => Promise<string | null>; // a net worth update; the error text, or null
  removeNetWorth: (id: string) => Promise<string | null>;
  editNetWorth: (id: string, amount: number, date: string) => Promise<string | null>; // change an update; the error text, or null
  restoreNetWorth: (id: string) => Promise<string | null>; // bring back an update just deleted (Undo)
  incomeCats: string[]; // what can be picked for income: built-in, then the person's own
  addIncomeCategory: (name: string) => Promise<IncomeCatResult>;
  removeIncomeCategory: (name: string) => Promise<void>; // one of the person's own only
  sessions: SessionInfo[] | null; // where the account is signed in now (null: not known)
  dismissed: ReadonlySet<string>; // notifications the person dismissed (their keys)
  noticeKinds: ReadonlySet<NoticeKind>; // the kinds of notification that are switched on
  dismissNotice: (key: string) => Promise<void>;
  setNoticeKind: (kind: NoticeKind, on: boolean) => Promise<void>;
  features: ReadonlySet<Feature>; // the parts that show (Settings, Features; Net worth needs Plan)
  chosenFeatures: ReadonlySet<Feature>; // the parts as the person switched them (Net worth stays chosen while Plan is off)
  setFeature: (feature: Feature, on: boolean) => Promise<void>;
  showDismissed: () => Promise<void>; // bring every dismissed notification back
  categories: CategoryInfo[]; // everything that can be picked: built-in, own and the imported plan's, merged
  sync: SyncState;
  syncEnabled: boolean;
  toastMsg: string | null;
  toastAction: ToastAction | null; // a button in the message (Undo)
  toast: (msg: string, action?: ToastAction) => void;
  // link (2.4): what is kept beside the payment about its card
  addEntry: (input: NewEntryInput, id?: string, link?: LinkPatch) => Promise<string>; // the new payment's id (2.2: a given one, when a repeat's set-up fell back to a plain save)
  updateEntry: (id: string, changes: Partial<NewEntryInput>, link?: LinkPatch) => Promise<void>;
  removeEntry: (id: string) => Promise<void>;
  undoEntry: (before: Entry, link?: CardLink | null) => Promise<void>; // puts a payment back as it was before an edit or a delete
  addDue: (i: DueInput) => Promise<string | null>; // null when it worked, else what to tell the person
  editDue: (id: string, i: DueInput) => Promise<string | null>;
  toggleDone: (id: string, done: boolean) => Promise<void>;
  removeDue: (id: string) => Promise<void>; // take an item off the due list (swipe to delete)
  addCategory: (name: string, group: Cat) => Promise<AddResult>;
  removeCategory: (name: string) => Promise<void>;
  previewRename: (from: string, to: string) => RenamePlan; // 2.5.2: what renaming one of the person's own categories would move
  renameCategory: (from: string, to: string, agreed: RenameReady) => Promise<RenamePlan>; // agreed: what the person was shown
  saveBudgets: (budgets: { name: string; amount: number }[]) => Promise<void>;
  addSettlement: (input: NewSettlementInput) => Promise<void>;
  removeSettlement: (id: string) => Promise<void>;
  createGroup: (name: string, kind: GroupKind, displayName: string) => Promise<string>;
  joinGroup: (code: string, displayName: string) => Promise<string>;
  resetInvite: (groupId: string) => Promise<string>;
  leaveGroup: (groupId: string) => Promise<void>;
  removeMember: (groupId: string, userId: string) => Promise<void>;
  makeAdmin: (groupId: string, userId: string) => Promise<void>; // the primary admin only
  revokeAdmin: (groupId: string, userId: string) => Promise<void>; // the primary admin only
  makePrimaryAdmin: (groupId: string, userId: string) => Promise<void>; // the primary admin hands the role over
  claimPrimaryAdmin: (groupId: string) => Promise<void>; // a group with no primary admin: its longest-standing admin takes over
  circle: () => Promise<CircleMember[]>; // who is in the Circle (asks the server; throws when offline or the database has no 1.28 yet)
  newCircleCode: () => Promise<string>;
  joinCircle: (code: string) => Promise<string>; // returns the name of the person whose code it was
  removeFromCircle: (userId: string) => Promise<void>;
  sharedGoals: SharedGoalsApi;
  sharedUdhaar: SharedUdhaarApi;
  circleCode: string | null; // a Circle link was opened: the code it carried
  clearCircleCode: () => void;
  setDisplayName: (groupId: string, name: string) => Promise<void>;
  setTripDates: (groupId: string, starts: string | null, ends: string | null) => Promise<void>; // admins, trips
  setGroupClosed: (groupId: string, closed: boolean) => Promise<void>; // admins, trips: close or reopen
  setUsualSplit: (groupId: string, split: UsualSplit | null) => Promise<void>; // admins, flatmates
  setGroupSimplify: (groupId: string, on: boolean) => Promise<void>; // admins: settle up in the fewest payments, or pair by pair (2.1)
  // 2.2: repeats in a group, done by the server; they need a connection and throw the server's reason when refused
  addGroupRepeat: (r: NewGroupRepeat) => Promise<void>;
  logGroupRepeat: (id: string, month: string, entryId: string) => Promise<void>; // the same entryId on a retry
  skipGroupRepeat: (id: string, month: string) => Promise<void>;
  editGroupRepeat: (id: string, amount: number, day: number, shares: Shares) => Promise<void>;
  stopGroupRepeat: (id: string) => Promise<void>;
  restoreBackup: (b: Extract<BackupParse, { ok: true }>) => Promise<{ added: number; updated: number }>;
  syncNow: () => void;
  signUp: (email: string, password: string) => Promise<'signed-in' | 'confirm'>;
  signInWithPassword: (email: string, password: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  recovering: boolean; // the person opened a reset link: signed in, and now choosing a new password
  authNotice: { text: string; bad: boolean } | null; // what a link from an email led to, to be shown in Settings
  dismissAuthNotice: () => void;
  changePassword: (password: string) => Promise<void>;
  signOutOthers: () => Promise<void>;
  signOutEverywhere: () => Promise<void>;
  signOut: () => Promise<void>;
  eraseAll: () => Promise<void>;
}
