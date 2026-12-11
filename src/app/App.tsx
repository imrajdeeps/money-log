import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useMatches, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { AppProvider, useApp } from '../data/context.tsx';
import { FeatureGate, LockScreen, SettingsScreen, ThemeToggle, cleanSection } from '../features/settings/index.ts';
import { lastTab } from '../core/features.ts';
import type { LastTab } from '../core/features.ts';
import type { SettingsSection } from '../features/settings/index.ts';
import { Splash } from '../ui/Splash.tsx';
import { Logo } from '../ui/Logo.tsx';
import { playTick } from '../ui/sound.ts';
import { Icon } from '../ui/Icon.tsx';
import type { IconName } from '../ui/Icon.tsx';
import { AllPayments, QuickLog, smsFromHash } from '../features/payments/index.ts';
import { SyncPill } from '../ui/SyncPill.tsx';
import { AnalyticsScreen } from '../features/analytics/index.ts';
import { CashFlowScreen } from '../features/cashflow/index.ts';
import { CircleScreen } from '../features/circle/index.ts';
import { UdhaarScreen } from '../features/udhaar/index.ts';
import { GroupsScreen } from '../features/groups/index.ts';
import { HomeScreen } from '../features/home/index.ts';
import type { Section } from '../features/home/index.ts';
import type { Group } from '../core/logic.ts';
import { groupInAddress, monthInAddress, monthSearch } from '../core/monthAddress.ts';
import { MonthScreen } from '../features/month/index.ts';
import { NotificationBell, NotificationsScreen, usePhoneReminders } from '../features/notifications/index.ts';
import { planTab } from '../data/phonePrefs.ts';
import type { PlanTab } from '../data/phonePrefs.ts';
import { NetWorthHistory, PlanScreen } from '../features/plan/index.ts';
import { TourHost } from '../features/tour/index.ts';
import type { OpenTarget } from '../core/notifications.ts';
import type { ReminderTarget } from '../core/reminders.ts';
import type { TourPage } from '../core/tour.ts';
import { VERSION } from '../core/version.ts';
import { useLang } from '../data/useLang.ts';
import { useNativeEntry } from './useNativeEntry.ts';
import * as ui from '../ui/styles.ts';
import * as sh from './shellStyles.ts';
import { tr } from '../core/i18n.ts';

// Everything is a page with its own address, so a refresh and the back button stay where they were:
//   /  /month  /plan  /payments  /add  /groups  /circle  /groups/<id>  /groups/<id>/settings  /settings  /settings/<part>
// The Overview, Settings and Add expense stay mounted behind the others (they keep their place and a half-typed payment);
// the other pages are drawn only while they are showing.
type Page = 'home' | 'settings' | 'add' | Section;

const PLAN_TAB_OF: Partial<Record<string, PlanTab>> = { networth: 'worth', goals: 'goals', due: 'due' };
const ROUTES = { month: '/month', plan: '/plan', groups: '/groups', payments: '/payments', goals: '/goals', analytics: '/analytics', cashflow: '/cashflow', circle: '/circle', udhaar: '/udhaar', notifications: '/notifications', networth: '/networth' } as const;
const SECTIONS = Object.keys(ROUTES) as Section[];
const TITLES: Record<Section, string> = { month: 'Month', plan: 'Plan', groups: 'Groups', payments: 'All payments', goals: 'Goals', analytics: 'Insights', cashflow: 'Cash flow', circle: 'Your Circle', udhaar: 'Udhaar', notifications: 'Notifications', networth: 'Net worth history' };

const SPLASH_MS = 500; // how long the start screen stays, at least

// The places in the bars (version 2.1): Groups first, as groups are what the app is mostly for. The fourth follows Settings, Features:
// Plan when it is on, else Udhaar, else All payments. wide: the word on a wide screen, where there is room.
type NavId = 'groups' | 'home' | 'month' | LastTab;
const NAV_ITEMS: Record<NavId, { label: string; wide?: string; icon: IconName }> = {
  groups: { label: 'Groups', icon: 'groups' },
  home: { label: 'Home', wide: 'Overview', icon: 'home' },
  month: { label: 'Month', icon: 'month' },
  plan: { label: 'Plan', icon: 'plan' },
  udhaar: { label: 'Udhaar', icon: 'udhaar' },
  payments: { label: 'Payments', wide: 'All payments', icon: 'list' },
};
const navIds = (last: LastTab): NavId[] => ['groups', 'home', 'month', last];

// One place in the phone's bottom bar: an icon with its word, the open one lit.
function TabButton({ id, current, onClick }: Readonly<{ id: NavId; current: boolean; onClick: () => void }>) {
  const item = NAV_ITEMS[id];
  return (
    <button type="button" data-tour={id} className={sh.tabBtn(current)} aria-current={current ? 'page' : undefined} onClick={onClick}>
      <span className={sh.tabIcon(current)}><Icon name={item.icon} size={23} stroke={current ? 2 : 1.75} /></span>{tr(item.label)}
    </button>
  );
}

// the page's width on a wide screen, as on the design: All payments 880, Notifications 760 (with the 32px sides), the rest 720 or the whole frame
function pageBox(wide: boolean, width?: 'payments' | 'notes'): string {
  if (wide) return '';
  if (width === 'payments') return 'max-w-[816px] mx-auto';
  return width === 'notes' ? 'max-w-[696px] mx-auto' : sh.page;
}

function PageBody({ title, intro, lead = false, back, backLabel = tr('Overview'), onBack, wide = false, width, children }: Readonly<{ title: string; intro?: string; lead?: boolean; back?: boolean; backLabel?: string; onBack?: () => void; wide?: boolean; width?: 'payments' | 'notes'; children: ReactNode }>) {
  const box = pageBox(wide, width);
  return (
    <section className={`${box} ${back ? '-mt-2' : ''} animate-page-in`} aria-labelledby="page-title">
      <div className="flex flex-col gap-0.5 mb-[18px]">
        {back && <button type="button" className={ui.backLink} onClick={onBack}><Icon name="back" size={20} stroke={2} />{backLabel}</button>}
        <h2 id="page-title" className="m-0 text-[24px] leading-[30px] font-bold">{tr(title)}</h2>
        {intro && <p className={lead ? 'mt-1 mb-0 text-[15px] leading-[22px] text-muted lg:max-w-[640px]' : 'm-0 text-[14px] leading-5 text-muted'}>{intro}</p>}
      </div>
      {children}
    </section>
  );
}

// Which page the route is: Settings and Add by their own paths, a section by its path or one under it, else the Overview.
function pageOf(routeId: string | undefined): Page {
  if (routeId?.startsWith('/settings')) return 'settings';
  if (routeId === '/add') return 'add';
  return SECTIONS.find((s) => routeId === ROUTES[s] || routeId?.startsWith(`${ROUTES[s]}/`)) ?? 'home';
}

function Shell() {
  const app = useApp();
  const navigate = useNavigate();
  const routeId = useMatches({ select: (ms) => ms.at(-1)?.routeId });
  const page = pageOf(routeId);
  const params = useParams({ strict: false }) as { part?: string; groupId?: string };
  const section = cleanSection(params.part); // the part of Settings that is open, if any
  const groupId = params.groupId; // the group that is open, if any
  const onMonth = useSearch({ from: '/month', shouldThrow: false });
  const group = groupInAddress(onMonth?.g); // the Month page shows just this group's categories
  const month = monthInAddress(onMonth?.m); // and this month, when it is not the current one
  const addSearch = useSearch({ from: '/add', shouldThrow: false });
  const addCategory = addSearch?.category; // Add expense starts with this category
  const addKind = addSearch?.kind; // or on Received
  const addGroup = addSearch?.group; // or for one group
  const addBill = useMemo(() => (addSearch?.card ? { card: addSearch.card, amount: addSearch.amount ?? '' } : undefined), [addSearch?.card, addSearch?.amount]); // or to pay a card's bill
  // a bank message handed over in the address (#sms=...) by a phone shortcut: Add expense reads it once
  const [sms, setSms] = useState<string | null>(() => smsFromHash(window.location.hash));
  const [picture, setPicture] = useState<Blob | null>(null); // a picture shared into the Android app: Add expense takes it as a receipt photo
  // The start screen stays for at least a moment (not at all with reduced motion), then fades while the app appears under it.
  const [held, setHeld] = useState(false);
  const [splashGone, setSplashGone] = useState(false);
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const t = window.setTimeout(() => setHeld(true), reduced ? 0 : SPLASH_MS);
    return () => window.clearTimeout(t);
  }, []);
  const showApp = app.ready && held;
  useEffect(() => {
    if (!showApp) return;
    const t = window.setTimeout(() => setSplashGone(true), 350);
    return () => window.clearTimeout(t);
  }, [showApp]);
  const amountRef = useRef<HTMLInputElement>(null);
  const anchor = useRef<string | undefined>(undefined); // a part of the next page to scroll to (net worth, on the Plan page)

  const goHome = useCallback(() => { void navigate({ to: '/' }); }, [navigate]);
  const clearSms = useCallback(() => {
    setSms(null);
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* the address bar is only cosmetic */ }
  }, []);
  useEffect(() => {
    const onHash = () => { const t = smsFromHash(window.location.hash); if (t) setSms(t); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const goAdd = useCallback(() => { void navigate({ to: '/add' }); }, [navigate]);
  const goAddIncome = useCallback(() => { void navigate({ to: '/add', search: { kind: 'in' } }); }, [navigate]);
  const goAddGroup = useCallback((id: string) => { void navigate({ to: '/add', search: { group: id } }); }, [navigate]);
  const goAddFor = useCallback((category: string) => { void navigate({ to: '/add', search: { category } }); }, [navigate]);
  const goPage = useCallback((to: Section, part?: string) => {
    // 2.5: a part of Plan is a tab: open it on that tab
    const tab = PLAN_TAB_OF[part ?? ''];
    if ((to === 'plan' || to === 'goals') && (tab || to === 'goals')) planTab.save(tab ?? 'goals');
    anchor.current = part;
    void navigate({ to: ROUTES[to] });
  }, [navigate]);
  const goMonth = useCallback((g?: Group) => { void navigate({ to: '/month', search: monthSearch(g) }); }, [navigate]);
  // on the Month page itself: a group keeps the month, a month keeps the group and takes the place of the last one in the history
  const pickGroup = useCallback((g?: Group) => { void navigate({ to: '/month', search: monthSearch(g, month) }); }, [navigate, month]);
  const pickMonth = useCallback((m?: string) => { void navigate({ to: '/month', search: monthSearch(group, m), replace: true, resetScroll: false }); }, [navigate, group]);
  const goGroup = useCallback((id?: string, settings = false) => {
    if (!id) void navigate({ to: '/groups' });
    else void navigate(settings ? { to: '/groups/$groupId/settings', params: { groupId: id } } : { to: '/groups/$groupId', params: { groupId: id } });
  }, [navigate]);
  const goSettings = useCallback((to?: SettingsSection) => { void navigate(to ? { to: '/settings/$part', params: { part: to } } : { to: '/settings' }); }, [navigate]);
  const goCard = useCallback((id?: string) => { void navigate({ to: '/settings/$part', params: { part: 'cards' }, search: id ? { card: id } : {} }); }, [navigate]);
  // a notification opens the screen it is about
  const openNotice = useCallback((t: OpenTarget) => {
    if (t.to === 'plan') goPage('plan', t.part);
    else if (t.to === 'month') goMonth();
    else if (t.to === 'group') goGroup(t.id);
    else if (t.to === 'card') goCard(t.id);
    else goSettings(t.part);
  }, [goPage, goMonth, goGroup, goSettings, goCard]);
  // the tour moves the page behind its card
  const tourGo = useCallback((to: TourPage) => {
    if (to === 'home') goHome();
    else if (to === 'settings') goSettings();
    else if (to === 'about') goSettings('about');
    else goPage(to);
  }, [goHome, goSettings, goPage]);
  // 2.5: the Goals address (/goals, from a link or the history) opens Plan on its Goals tab
  useLayoutEffect(() => { if (page === 'goals') planTab.save('goals'); }, [page]); // before the first paint: no flash of another tab
  // Whichever way the address changed (a tap, the back button, a link), the page starts at the top, or at the part that
  // was asked for; and Add expense puts the cursor in the amount.
  useEffect(() => {
    const part = anchor.current ? document.getElementById(anchor.current) : null;
    anchor.current = undefined;
    if (part) part.scrollIntoView(); else window.scrollTo(0, 0);
    if (page === 'add') amountRef.current?.focus({ preventScroll: true });
  }, [page, section, group, groupId]);

  // A reset link was opened: the new password is chosen in Settings. A link that failed: a new one is asked for there.
  useEffect(() => {
    if (app.ready && !app.locked && (app.recovering || app.authNotice)) goSettings(app.recovering ? 'password' : 'account');
  }, [app.ready, app.recovering, app.authNotice, app.locked, goSettings]);
  // A join link was opened: show where it can be used, once the PIN screen (if any) is out of the way.
  useEffect(() => { if (app.ready && app.joinCode && !app.locked) goPage('groups'); }, [app.ready, app.joinCode, app.locked, goPage]);
  useEffect(() => { if (sms && app.ready && !app.locked) goAdd(); }, [sms, app.ready, app.locked, goAdd]);
  const goTarget = useCallback((to: ReminderTarget) => { if (to.to === 'add') goAdd(); else openNotice(to); }, [goAdd, openNotice]);
  useNativeEntry({ ready: app.ready, locked: app.locked, goAdd, goAddIncome, goMonth, goTarget, setSms, setPicture, toast: app.toast });
  usePhoneReminders();
  const clearPicture = useCallback(() => setPicture(null), []);
  useEffect(() => { if (app.ready && app.circleCode && !app.locked) goPage('circle'); }, [app.ready, app.circleCode, app.locked, goPage]);
  // The PIN screen must not sit under an open dialog (they are drawn above the page): close them all before it is painted
  // and before it puts the focus in its PIN field.
  useLayoutEffect(() => {
    if (app.locked) document.querySelectorAll<HTMLDialogElement>('.app dialog[open]').forEach((d) => d.close());
  }, [app.locked]);

  useEffect(() => { if (app.toastMsg) playTick(); }, [app.toastMsg]); // a soft tick as a message appears (off in Settings)

  if (!showApp) return <Splash />;

  const toast = (
    <div key={app.toastMsg} className={`${sh.toast} animate-toast`} role="status" aria-live="polite">
      {app.toastMsg}
      {app.toastAction && <button type="button" className={sh.toastButton} onClick={() => { const a = app.toastAction!; app.toast(''); void a.run(); }}>{app.toastAction.label}</button>}
    </div>
  ); // a new message is a new element, so it slides in again
  // a page shows under its tab, as on the design: Goals under Plan, the Circle under Groups; Insights and Cash flow keep the Month tab lit on a phone only
  const PARENT: Partial<Record<Page, Page>> = { goals: 'plan', circle: 'groups', networth: 'plan' };
  const TAB_PARENT: Partial<Record<Page, Page>> = { ...PARENT, analytics: 'month', cashflow: 'month' };
  const current = (id: Page) => (page === id || PARENT[page] === id ? 'page' : undefined);
  const currentTab = (id: Page) => (page === id || TAB_PARENT[page] === id ? 'page' : undefined);
  const nav = navIds(lastTab(app.features));
  const openNav = (id: NavId) => (id === 'home' ? goHome() : goPage(id));
  const openFeatures = () => goSettings('features');

  return (
    <>
      {!splashGone && <Splash leaving />}
      {app.locked && <LockScreen />}
      <TourHost version={VERSION} ready={showApp && splashGone && !app.locked && !app.joinCode && !app.recovering} hasData={app.entries.length > 0} features={app.features} go={tourGo} onStart={(c) => { if (c === 'split') goPage('groups'); else goAdd(); }} />
      <div className={sh.app} inert={app.locked}>
      <header className={page === 'add' ? `${sh.top} max-lg:hidden` : sh.top}>
        <div className={sh.topRow}>
        <div className={sh.brand}><Logo size={30} /><h1>{tr('Hisaab')}</h1></div>
        <nav className={sh.topNav} aria-label={tr('Sections')}>
          {nav.map((id) => <button key={id} type="button" data-tour={id} className={sh.topNavBtn(!!current(id))} aria-current={current(id)} onClick={() => openNav(id)}>{tr(NAV_ITEMS[id].wide ?? NAV_ITEMS[id].label)}</button>)}
          <button type="button" data-tour="settings" className={sh.topNavBtn(!!current('settings'))} aria-current={current('settings')} onClick={() => goSettings()}>{tr('Settings')}</button>
        </nav>
        <div className={sh.topActions}>
          <span className="max-lg:hidden"><SyncPill onOpenSettings={() => goSettings('account')} /></span>
          <NotificationBell onOpen={() => goPage('notifications')} current={page === 'notifications'} />
          <ThemeToggle />
          <button type="button" data-tour="add" className={ui.btn('solid', 'none', sh.addBtn)} aria-current={current('add')} onClick={goAdd}><Icon name="plus" size={20} />{tr('Add expense')}</button>
          <button type="button" data-tour="settings" className={`${ui.iconBtn} ${sh.gear}`} aria-label={tr('Settings')} aria-current={current('settings')} onClick={() => goSettings()}>
            <Icon name="settings" />
          </button>
        </div>
        </div>
      </header>
      {app.storageKind === 'memory' && (
        <p className={ui.banner} role="alert">
          {tr('This browser would not let Hisaab keep data, so payments will be lost when you close it. Open it in a normal (not private) window.')}
        </p>
      )}
      <main className={page === 'add' ? sh.mainAdd : sh.main}>
        <div hidden={page !== 'home'} className="animate-page-in"><HomeScreen open={goPage} openMonth={goMonth} openGroup={goGroup} openAdd={goAdd} openAddIncome={goAddIncome} goSettings={() => goSettings()} openAccount={() => goSettings('account')} openCard={goCard} /></div>
        <div hidden={page !== 'settings'} className="animate-page-in">
          <SettingsScreen section={section} onSection={(s) => (s === 'notifications' ? goPage('notifications') : goSettings(s))} />
        </div>
        <div hidden={page !== 'add'} className="animate-page-in">
          <PageBody title={tr('Add expense')} back onBack={goHome} wide><QuickLog amountRef={amountRef} onSaved={goHome} category={addCategory} kind={addKind} group={addGroup} bill={addBill} sms={sms} onSms={clearSms} picture={picture} onPicture={clearPicture} onSeeAll={() => goPage('payments')} /></PageBody>
        </div>
        {page === 'month' && <div className="animate-page-in"><MonthScreen group={group} month={month} onGroup={pickGroup} onMonth={pickMonth} onAddExpense={goAddFor} onInsights={() => goPage('analytics')} onCashFlow={() => goPage('cashflow')} onGroupSettings={(id) => goGroup(id, true)} /></div>}
        {(page === 'plan' || page === 'goals') && <div className="animate-page-in"><FeatureGate feature="plan" heading={TITLES.plan} onOpen={openFeatures}><PlanScreen onUdhaar={() => goPage('udhaar')} onFeatures={openFeatures} onNetWorth={() => goPage('networth')} /></FeatureGate></div>}
        {page === 'groups' && <div className="animate-page-in"><GroupsScreen groupId={groupId} settings={routeId === '/groups/$groupId/settings'} onOpen={goGroup} openSettings={() => goSettings('account')} openCircle={() => goPage('circle')} openUdhaar={() => goPage('udhaar')} onAdd={goAddGroup} /></div>}
        {page === 'udhaar' && <PageBody title={TITLES.udhaar} intro={tr('Money lent or borrowed with friends. Private unless you share an entry with someone in your Circle.')} back onBack={goHome} wide><FeatureGate feature="udhaar" onOpen={openFeatures}><UdhaarScreen /></FeatureGate></PageBody>}
        {page === 'circle' && <PageBody title={TITLES.circle} lead intro={tr('People you can add to a group or a shared goal without a code. They see only what you share with them.')} back backLabel={tr('Groups')} onBack={() => goPage('groups')} wide><CircleScreen /></PageBody>}
        {page === 'cashflow' && <PageBody title={TITLES.cashflow} back backLabel={tr('Month')} onBack={() => goPage('month')} wide><FeatureGate feature="insights" onOpen={openFeatures}><CashFlowScreen onAdd={goAddIncome} /></FeatureGate></PageBody>}
        {page === 'analytics' && <PageBody title={TITLES.analytics} back backLabel={tr('Month')} onBack={() => goPage('month')} wide><FeatureGate feature="insights" onOpen={openFeatures}><AnalyticsScreen /></FeatureGate></PageBody>}
        {page === 'networth' && <PageBody title={TITLES.networth} intro={tr('Every figure you saved, from a check-in or typed in. You can change or delete any of them.')} back backLabel={tr('Plan')} onBack={() => goPage('plan')} wide><FeatureGate feature="worth" onOpen={openFeatures}><NetWorthHistory /></FeatureGate></PageBody>}
        {page === 'notifications' && <PageBody title={TITLES.notifications} intro={tr('Gentle notes. They stay here until you act on them or dismiss them.')} width="notes"><NotificationsScreen onOpen={openNotice} /></PageBody>}
        {page === 'payments' && <PageBody title={TITLES.payments} back onBack={goHome} width="payments"><AllPayments /></PageBody>}
      </main>


      {/* Groups first (version 2.1: "main use is groups"); the last place follows Settings, Features */}
      <nav className={page === 'add' ? `${sh.tabs} max-lg:hidden` : sh.tabs} aria-label={tr('Sections')}>
        {nav.slice(0, 2).map((id) => <TabButton key={id} id={id} current={!!currentTab(id)} onClick={() => openNav(id)} />)}
        <button type="button" data-tour="add" className={sh.fab} aria-label={tr('Add expense')} aria-current={currentTab('add')} onClick={goAdd}><Icon name="plus" size={28} stroke={2.2} /></button>
        {nav.slice(2).map((id) => <TabButton key={id} id={id} current={!!currentTab(id)} onClick={() => openNav(id)} />)}
      </nav>
      {toast}
      </div>
    </>
  );
}

export default function App() {
  const lang = useLang();
  // the texts are looked up while drawing, so a new language draws the whole screen again from the top (the data stays)
  return (
    <AppProvider>
      <Shell key={lang} />
    </AppProvider>
  );
}
