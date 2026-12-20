import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { AdminApiError, adminFetch, adminMutation, type AdminSession } from '@/lib/admin-client';
import { useDrawer } from './useDrawer';
import { useMediaQuery } from './useMediaQuery';
import { useLegacyTableCards } from './useLegacyTableCards';
import { AlertsBell } from './AlertsBell';
import { getAdminCalendar, setAdminCalendar, type AdminCalendar } from '../utils/dates';
import { getMarketSelection, pruneMarketSelection, setMarketSelection } from '../lib/market-switch';
import { parseAdminMarkets, servedMarkets, type AdminMarket } from '../utils/markets';

type NavItem = { href: string; label: string; permission?: string };
type NavSection = { title: string; items: NavItem[] };

const NAV_SECTIONS: NavSection[] = [
  {
    title: 'القيادة والمراقبة',
    items: [
      { href: '/admin/command-center', label: 'مركز القيادة الحي', permission: 'command.center.view' },
      { href: '/admin/health-dashboard', label: 'لوحة صحة النظام', permission: 'command.center.view' },
      // P14.23: real-user web vitals (p75 per page type) against the plan's budgets.
      { href: '/admin/web-vitals', label: 'أداء الموقع للمستخدمين', permission: 'command.center.view' },
      // #960: the telemetry board (health, demand heatmap, command centre) was reachable only by URL.
      { href: '/admin/dashboard', label: 'لوحة القياس الحية', permission: 'command.center.view' },
      // needs-review admin-ops-monitoring 3 and 13: both pages were reachable only by URL.
      { href: '/admin/today', label: 'اليوم', permission: 'command.center.view' },
      // issue 1235: the urgent-alert inbox behind the bell.
      { href: '/admin/alerts', label: 'التنبيهات العاجلة', permission: 'command.center.view' },
      { href: '/admin/approvals', label: 'بانتظار موافقتي' },
      { href: '/admin/orders', label: 'دورة الطلبات', permission: 'order.read' },
      { href: '/admin/analytics-suite', label: 'التحليلات', permission: 'analytics.read' },
      { href: '/admin/analytics', label: 'التحليلات الداخلية', permission: 'analytics.read' },
      { href: '/admin/reports', label: 'التقارير التشغيلية', permission: 'analytics.read' },
      { href: '/admin/search', label: 'البحث الشامل', permission: 'user.read' },
      { href: '/admin/fraud-monitoring', label: 'مراقبة الاحتيال' },
      { href: '/admin/risk-dashboard', label: 'لوحة المخاطر', permission: 'analytics.read' },
    ],
  },
  {
    title: 'المزودون والاعتمادات',
    items: [
      { href: '/admin/provider-moderation', label: 'تدقيق واعتماد المزودين' },
      { href: '/admin/provider-360', label: 'ملف المزود 360', permission: 'crm.read' },
      { href: '/admin/license-expiry', label: 'تراخيص قاربت على الانتهاء' },
      { href: '/admin/seha-missing', label: 'تقارير طبية بلا رقم صحة' },
      { href: '/admin/facility-members', label: 'دعوات المنشآت وأعضاؤها' },
      { href: '/admin/service-offers', label: 'خدمات المزودين وأسعارها' },
      { href: '/admin/provider-audits', label: 'سجلات تدقيق المزودين' },
      { href: '/admin/insurance-queue', label: 'طابور الموافقات التأمينية' },
      { href: '/admin/insurance-companies', label: 'شركات التأمين المعتمدة' },
      { href: '/admin/pharmacy-procurement', label: 'توريدات ومخازن الأدوية' },
      { href: '/admin/nursing-portal', label: 'بوابة وإدارة التمريض' },
      { href: '/admin/support-tickets', label: 'تذاكر الدعم والشكاوى' },
      { href: '/admin/config-portal', label: 'بوابة الإعدادات العامة' },
    ],
  },
  {
    title: 'الماليات',
    items: [
      { href: '/admin/finance-suite', label: 'المالية والتسويات', permission: 'finance.read' },
      { href: '/admin/disputes', label: 'النزاعات المالية', permission: 'disputes.resolve' },
      { href: '/admin/payouts', label: 'دفعات المزودين', permission: 'finance.read' },
      { href: '/admin/returns', label: 'طلبات الإرجاع والاسترداد' },
      { href: '/admin/financial-ledger', label: 'دفتر الأستاذ المالي' },
      { href: '/admin/commissions', label: 'العمولات والأستاذ', permission: 'finance.read' },
      { href: '/admin/refund-policy', label: 'سياسة الإلغاء والاسترداد', permission: 'finance.read' },
    ],
  },
  {
    title: 'العملاء والنمو',
    items: [
      { href: '/admin/crm', label: 'CRM 360', permission: 'crm.read' },
      { href: '/admin/segments', label: 'شرائح العملاء', permission: 'crm.read' },
      { href: '/admin/gdpr', label: 'خصوصية البيانات', permission: 'gdpr.manage' },
      { href: '/admin/legal-policies', label: 'السياسات القانونية', permission: 'gdpr.manage' },
      { href: '/admin/content-growth', label: 'المحتوى والنمو', permission: 'cms.edit' },
      { href: '/admin/home-curation', label: 'ترتيب الصفحة الرئيسية', permission: 'cms.edit' },
      { href: '/admin/search-intelligence', label: 'ذكاء وتحليلات البحث' },
      { href: '/admin/medicines-catalog', label: 'كتالوج الأدوية' },
      { href: '/admin/shortage-reports', label: 'بلاغات نقص الأدوية', permission: 'catalog.read' },
      { href: '/admin/image-suggestions', label: 'اقتراحات صور الأدوية', permission: 'catalog.read' },
      { href: '/admin/catalog-manager', label: 'كتالوج الأشعة والتحاليل والتمريض' },
      { href: '/admin/service-proposals', label: 'اقتراحات المزودين', permission: 'catalog.read' },
      { href: '/admin/price-override-audit', label: 'تدقيق أسعار الأدوية' },
      { href: '/admin/price-reviews', label: 'مراجعات الأسعار', permission: 'catalog.read' },
      { href: '/admin/guest-jobs', label: 'إعلانات وظائف الزوار', permission: 'facility.edit' },
      { href: '/admin/article-review', label: 'مراجعة مقالات الأطباء', permission: 'cms.edit' },
      { href: '/admin/reviews-moderation', label: 'مراجعة تقييمات المرضى', permission: 'reviews.moderate' },
      { href: '/admin/pregnancy-weeks', label: 'أسابيع الحمل', permission: 'cms.edit' },
      { href: '/admin/loyalty-config', label: 'إعدادات الولاء' },
      { href: '/admin/live-chat-console', label: 'الشات الحي' },
      { href: '/admin/appointments-oversight', label: 'إشراف المواعيد' },
      { href: '/admin/broadcast-monitor', label: 'مراقبة البث' },
      { href: '/admin/users-management', label: 'إدارة المستخدمين' },
      { href: '/admin/locations', label: 'إدارة المدن والأحياء' },
      { href: '/admin/impersonation', label: 'جلسات الدعم المقيّدة', permission: 'user.impersonate' },
    ],
  },
  {
    title: 'النظام',
    items: [
      { href: '/admin/rbac', label: 'الأدوار والصلاحيات', permission: 'rbac.manage' },
      { href: '/admin/sub-admins', label: 'المسؤولون الفرعيون', permission: 'rbac.manage' },
      { href: '/admin/system-ops', label: 'تشغيل النظام', permission: 'ops.queues.manage' },
      // D-16 / #953 (owner 2026-10-10): module switches are super-admin only: the new permission modules.manage (the reviewer adds it on the backend route).
      { href: '/admin/module-switches', label: 'مفاتيح الخدمات', permission: 'modules.manage' },
      // Issues 955 / 995: emergency maintenance + kill switches; the backend routes require modules.manage too.
      { href: '/admin/kill-switches', label: 'مفاتيح الطوارئ', permission: 'modules.manage' },
      // M-06: the markets console (read-only) — visibility for the markets M-01..M-05 scope.
      { href: '/admin/markets', label: 'الأسواق وإعداداتها', permission: 'markets.read' },
      { href: '/admin/notification-center', label: 'مركز الإشعارات والحملات', permission: 'notifications.send' },
      // #994: AI controls were reachable only by URL.
      { href: '/admin/ai-control', label: 'التحكم في الذكاء الاصطناعي', permission: 'settings.edit' },
      { href: '/admin/scheduled-reports', label: 'التقارير المجدولة', permission: 'reports.schedule.manage' },
      { href: '/admin/audit-logs', label: 'سجل التدقيق' },
      // 20.3: warn/error log lines (read-only); the page has its own six-language texts
      { href: '/admin/logs', label: 'سجلات النظام' },
      { href: '/admin/security', label: 'الأمان ومفاتيح الدخول' },
    ],
  },
];

/**
 * The signed-in admin's permissions, for pages that hide what the role cannot do (needs-review #907/#920/#922/#996):
 * the server still refuses; this only stops a read-only role from seeing buttons and sections that answer 403.
 */
const AdminPermissionsContext = createContext<Set<string> | null>(null);

/** True when the admin holds `permission`. Before the session loads (or outside the guard) nothing is granted. */
export function useCan(permission: string): boolean {
  const set = useContext(AdminPermissionsContext);
  return !!set && set.has(permission);
}

function permitted(item: NavItem, permissions: Set<string>) {
  // Single source of truth: nav visibility derives from the same route map,
  // so a link is never shown when its page would render a 403 panel.
  const required = item.permission ?? requiredPermissionFor(item.href);
  return !required || permissions.has(required);
}

// Per-page permission enforcement for direct-URL access (nav hiding alone is not enough).
// Vocabulary MUST match backend/src/common/permissions.ts exactly (dotted form).
// Underscore variants (command_center.view, scheduled_reports.manage) are never
// granted by the backend and previously locked those pages for every admin.
const ROUTE_PERMISSIONS: Record<string, string> = {
  '/admin/command-center': 'command.center.view',
  '/admin/fraud-monitoring': 'command.center.view',
  '/admin/risk-dashboard': 'analytics.read',
  '/admin/health-dashboard': 'command.center.view',
  '/admin/web-vitals': 'command.center.view',
  '/admin/dashboard': 'command.center.view',
  '/admin/today': 'command.center.view',
  '/admin/alerts': 'command.center.view',
  '/admin/orders': 'order.read',
  '/admin/order-detail': 'order.read',
  '/admin/broadcast-monitor': 'order.read',
  '/admin/appointments-oversight': 'appointment.read',
  '/admin/analytics-suite': 'analytics.read',
  '/admin/analytics': 'analytics.read',
  '/admin/reports': 'analytics.read', // the nav already declared analytics.read for this page; the route map missed it (re-audit A3 NEW-1)
  '/admin/search-intelligence': 'analytics.read',
  '/admin/finance-suite': 'finance.read',
  '/admin/financial-ledger': 'finance.read',
  '/admin/commissions': 'finance.read',
  '/admin/refund-policy': 'finance.read',
  '/admin/payouts': 'finance.read', // the page reads with finance.read; its approve / pay / reject buttons need finance.payout.approve
  '/admin/returns': 'finance.payout.approve',
  '/admin/disputes': 'disputes.resolve',
  '/admin/provider-moderation': 'facility.edit',
  '/admin/license-expiry': 'facility.edit',
  '/admin/seha-missing': 'appointment.read', // GET admin/medical-reports/without-seha-number needs APPOINTMENT_READ
  '/admin/facility-members': 'facility.edit',
  '/admin/service-offers': 'facility.edit',
  // The page lists and decides provider profile edits (provider-deltas), which need facility.edit.
  '/admin/provider-audits': 'facility.edit',
  '/admin/insurance-queue': 'order.read',
  '/admin/insurance-companies': 'order.read',
  '/admin/nursing-portal': 'appointment.read',
  '/admin/pharmacy-procurement': 'pharmacy.inventory.read',
  '/admin/medicines-catalog': 'catalog.read',
  '/admin/catalog-manager': 'catalog.read',
  '/admin/service-proposals': 'catalog.read',
  '/admin/price-override-audit': 'catalog.read',
  '/admin/price-reviews': 'catalog.read',
  '/admin/guest-jobs': 'facility.edit',
  '/admin/shortage-reports': 'catalog.read',
  '/admin/image-suggestions': 'catalog.read',
  '/admin/crm': 'crm.read',
  '/admin/provider-360': 'crm.read',
  '/admin/segments': 'crm.read',
  '/admin/support-tickets': 'crm.read',
  '/admin/live-chat-console': 'crm.read',
  '/admin/users-management': 'user.read',
  '/admin/search': 'user.read', // global search reads users first (nav already declared user.read); the route map missed it (re-audit A3 NEW-1)
  '/admin/gdpr': 'gdpr.manage',
  '/admin/legal-policies': 'gdpr.manage',
  '/admin/content-growth': 'cms.edit',
  '/admin/home-curation': 'cms.edit',
  '/admin/article-review': 'cms.edit',
  '/admin/reviews-moderation': 'reviews.moderate',
  '/admin/pregnancy-weeks': 'cms.edit',
  '/admin/loyalty-config': 'coupons.manage',
  // Owner decision 29: these pages' writes need the permission the backend names on them.
  '/admin/notification-center': 'notifications.send',
  '/admin/system-ops': 'ops.queues.manage',
  '/admin/module-switches': 'modules.manage',
  '/admin/kill-switches': 'modules.manage',
  '/admin/markets': 'markets.read',
  '/admin/config-portal': 'settings.edit',
  // POST / PUT / DELETE /admin/locations all need settings.edit (backend admin-location.controller.ts)
  '/admin/locations': 'settings.edit',
  '/admin/ai-control': 'settings.edit',
  '/admin/audit-logs': 'data.export',
  '/admin/logs': 'system.logs.view',
  '/admin/rbac': 'rbac.manage',
  '/admin/sub-admins': 'rbac.manage',
  '/admin/scheduled-reports': 'reports.schedule.manage',
  '/admin/impersonation': 'user.impersonate',
  // The page's only admin API (GET security/tunables) requires security.manage on the backend
  // (admin-security.controller.ts), so the page is gated on it (re-audit A3 NEW-1). The page also hosts the
  // admin's OWN passkey enrollment: a role that needs step-up actions must be granted security.manage
  // so its holder can enroll — role templates own that pairing.
  '/admin/security': 'security.manage',
  // /admin/approvals has no single permission: each row needs its own list permission and the page shows only the
  // rows the role can read (useCan inside the page), so every admin can open it. It is the one deliberate
  // exemption in the page-coverage test (route-permissions.test.ts) — no catalog permission fits an
  // aggregator whose rows span facility.edit / finance.read / catalog.read / reviews.moderate.
};

// Exact match first, then longest-prefix (covers dynamic routes such as
// /admin/orders/[kind]/[id], which inherit their section permission).
function requiredPermissionFor(pathname: string): string | undefined {
  if (ROUTE_PERMISSIONS[pathname]) return ROUTE_PERMISSIONS[pathname];
  let best: string | undefined;
  for (const prefix of Object.keys(ROUTE_PERMISSIONS)) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      if (!best || prefix.length > best.length) best = prefix;
    }
  }
  return best ? ROUTE_PERMISSIONS[best] : undefined;
}

export const AdminGuard = ({ children }: { children: React.ReactNode }) => {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [calendar, setCalendar] = useState<AdminCalendar>('gregory');
  const router = useRouter();
  const desktop = useMediaQuery('(min-width: 1024px)', true);
  const [navOpen, setNavOpen] = useState(false);
  const drawerOpen = navOpen && !desktop;
  const drawerRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const closeNav = React.useCallback(() => setNavOpen(false), []);
  useDrawer(drawerOpen, closeNav, drawerRef);
  useLegacyTableCards(mainRef, !loading && !!session);

  useEffect(() => {
    // Close the drawer after navigating.
    const close = () => setNavOpen(false);
    router.events.on('routeChangeComplete', close);
    return () => router.events.off('routeChangeComplete', close);
  }, [router.events]);

  useEffect(() => {
    setCalendar(getAdminCalendar());
    // Online presence: heartbeat every 60s so command-center counts admins.
    let timer: ReturnType<typeof setInterval> | null = null;
    const beat = () => {
      if (document.visibilityState !== 'visible') return;
      adminFetch('/auth/heartbeat', { method: 'POST', body: JSON.stringify({ client: 'admin' }) }).catch(() => null);
    };
    beat();
    timer = setInterval(beat, 60000);
    const onVis = () => beat();
    document.addEventListener('visibilitychange', onVis);
    return () => { if (timer) clearInterval(timer); document.removeEventListener('visibilitychange', onVis); };
  }, []);

  useEffect(() => {
    let mounted = true;
    adminFetch<AdminSession>('/api/admin/admin/session')
      .then((data) => {
        if (mounted) setSession(data);
      })
      .catch((error) => {
        if (!mounted) return;
        if (error instanceof AdminApiError && [401, 403].includes(error.status)) {
          router.replace(`/login?returnTo=${encodeURIComponent(router.asPath)}`);
          return;
        }
        setSession(null);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [router]);

  const permissionSet = useMemo(() => new Set(session?.permissions || []), [session]);
  // M-06b: the market switcher's options are the markets the backend SERVES (from
  // GET /admin/markets, markets.read only — an admin without it never sees the picker).
  const [market, setMarket] = useState<string | null>(null);
  const [served, setServed] = useState<AdminMarket[]>([]);
  const canReadMarkets = permissionSet.has('markets.read');
  useEffect(() => {
    if (!session || !canReadMarkets) return;
    let mounted = true;
    adminFetch<unknown>('/api/admin/admin/markets')
      .then((raw) => {
        if (!mounted) return;
        const options = servedMarkets(parseAdminMarkets(raw));
        setServed(options);
        // A stored selection the backend no longer serves would make the middleware
        // refuse every request (400 market_not_available): drop it and reload once so
        // the shell restarts on the default market.
        const before = getMarketSelection();
        const after = pruneMarketSelection(new Set(options.map((m) => m.id)));
        if (before && !after) { router.reload(); return; }
        setMarket(after);
        if (after) setMarketSelection(after, options.find((m) => m.id === after)?.currencyCode);
      })
      .catch(() => {
        if (!mounted) return;
        // With a selection stored, the likeliest cause of this read failing is the
        // selection itself (an unserved hint is refused before routing): clear + reload.
        if (getMarketSelection()) { setMarketSelection(null); router.reload(); }
      });
    return () => { mounted = false; };
  }, [session, canReadMarkets, router]);
  const sections = useMemo(
    () => NAV_SECTIONS.map((section) => ({ ...section, items: section.items.filter((item) => permitted(item, permissionSet)) })).filter((section) => section.items.length),
    [permissionSet],
  );

  async function logout() {
    try {
      await adminMutation('/auth/logout', 'POST');
    } finally {
      router.replace('/login');
    }
  }

  if (loading) {
    return <div className="min-h-dvh flex items-center justify-center bg-slate-950 text-white">جاري التحقق من جلسة الإدارة…</div>;
  }
  if (!session) return null;

  const requiredPermission = requiredPermissionFor(router.pathname);
  const canSeeAlerts = permissionSet.has('command.center.view');
  if (requiredPermission && !permissionSet.has(requiredPermission)) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50" dir="rtl">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow">
          <h1 className="text-xl font-bold text-slate-900">غير مصرح لك بعرض هذه الصفحة</h1>
          <p className="mt-2 text-sm text-slate-500">الصلاحية المطلوبة: {requiredPermission}</p>
          <Link href="/admin/command-center" className="mt-6 inline-block rounded-lg bg-slate-950 px-5 py-2.5 text-sm text-white">العودة لمركز القيادة</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 font-sans text-slate-900 lg:flex-row" dir="rtl">
      <header className="sticky top-0 z-30 flex items-center gap-3 bg-slate-950 pe-[max(12px,env(safe-area-inset-right))] ps-[max(12px,env(safe-area-inset-left))] pt-[env(safe-area-inset-top)] text-white shadow lg:hidden">
        <button
          type="button"
          onClick={() => setNavOpen(true)}
          aria-label="فتح القائمة"
          aria-expanded={drawerOpen}
          aria-controls="admin-nav"
          className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-slate-800"
        >
          <span aria-hidden="true" className="flex flex-col gap-1.5"><i className="block h-0.5 w-5 bg-current" /><i className="block h-0.5 w-5 bg-current" /><i className="block h-0.5 w-5 bg-current" /></span>
        </button>
        <span className="py-3 text-lg font-bold text-teal-300">نبض بلس</span>
        {canSeeAlerts ? <AlertsBell className="ms-auto" /> : null}
      </header>
      {drawerOpen ? <div className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden" aria-hidden="true" data-testid="nav-backdrop" onClick={closeNav} /> : null}
      <aside
        id="admin-nav"
        ref={drawerRef}
        tabIndex={-1}
        role={drawerOpen ? 'dialog' : undefined}
        aria-modal={drawerOpen ? true : undefined}
        aria-label="القائمة الرئيسية"
        // Below 1024 px the closed drawer is out of the tab order and the accessibility tree.
        // Its slide-out offset is max-lg only: an `ltr:` offset outranks `lg:translate-x-0` and shifted the desktop sidebar over the page.
        inert={!desktop && !drawerOpen}
        className={`fixed inset-y-0 start-0 z-50 flex h-dvh w-72 max-w-[85vw] shrink-0 flex-col bg-slate-950 text-white ${drawerOpen ? 'shadow-2xl' : 'max-lg:shadow-none lg:shadow-2xl'} transition-transform duration-200 motion-reduce:transition-none lg:sticky lg:top-0 lg:z-auto lg:max-w-none ${drawerOpen ? 'translate-x-0' : 'max-lg:translate-x-full max-lg:ltr:-translate-x-full'}`}
      >
        <div className="flex items-start justify-between border-b border-slate-800 px-6 pb-6 pt-[max(24px,env(safe-area-inset-top))]">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-wide text-teal-300">نبض بلس</h1>
            <p className="mt-1 text-sm text-slate-400">مركز التحكم المؤسسي</p>
            <p className="mt-3 truncate text-xs text-slate-500">{session.user.full_name || session.user.email || session.user.id}</p>
          </div>
          {canSeeAlerts ? <AlertsBell className="max-lg:hidden" /> : null}
          <button type="button" onClick={closeNav} aria-label="إغلاق القائمة" className="-me-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-xl hover:bg-slate-800 lg:hidden"><span aria-hidden="true">×</span></button>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4">
          {sections.map((section) => (
            <section key={section.title} className="mb-5">
              <h2 className="mb-1 px-3 text-[11px] font-bold tracking-wide text-slate-500">{section.title}</h2>
              {section.items.map((item) => {
                const active = router.pathname === item.href || router.pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`mb-1 flex min-h-11 items-center rounded-lg px-3 py-2.5 text-sm transition-colors ${active ? 'border-s-4 border-teal-300 bg-slate-800 font-bold text-teal-200' : 'text-slate-300 hover:bg-slate-900 hover:text-white'}`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </section>
          ))}
        </nav>
        <div className="space-y-2 border-t border-slate-800 p-4 pb-[max(16px,env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs text-slate-400">التقويم</span>
            <div className="flex gap-1 text-xs" role="group" aria-label="التقويم">
              {(['gregory', 'islamic-umalqura'] as AdminCalendar[]).map((cal) => (
                <button
                  key={cal}
                  onClick={() => { setAdminCalendar(cal); setCalendar(cal); router.reload(); }}
                  aria-pressed={calendar === cal}
                  className={`min-h-11 min-w-11 rounded px-2 py-1 ${calendar === cal ? 'bg-teal-600 text-white font-bold' : 'text-slate-400 hover:text-white'}`}
                >
                  {cal === 'gregory' ? 'ميلادي' : 'هجري'}
                </button>
              ))}
            </div>
          </div>
          {served.length ? (
            <div className="flex items-center justify-between px-1">
              <span className="text-xs text-slate-400">سوق العرض</span>
              <select
                aria-label="سوق العرض"
                value={market ?? ''}
                onChange={(e) => { const v = e.target.value || null; setMarketSelection(v, served.find((m) => m.id === v)?.currencyCode); setMarket(v); router.reload(); }}
                className="min-h-11 max-w-40 rounded bg-slate-800 px-2 py-1 text-xs text-white"
              >
                <option value="">الافتراضي</option>
                {served.map((m) => (
                  <option key={m.id} value={m.id}>{m.country} ({m.id})</option>
                ))}
              </select>
            </div>
          ) : null}
          <button onClick={logout} className="min-h-11 w-full rounded-lg px-3 py-2 text-start text-sm text-red-200 hover:bg-slate-900">
            تسجيل الخروج
          </button>
        </div>
      </aside>
      <main ref={mainRef} className="min-w-0 flex-1 bg-slate-50"><AdminPermissionsContext.Provider value={permissionSet}>{children}</AdminPermissionsContext.Provider></main>
    </div>
  );
};
