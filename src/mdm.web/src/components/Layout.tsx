import { Link, Outlet, useLocation } from "react-router";
import { useAuthStore } from "../stores/authStore";
import { useEventStore } from "../stores/eventStore";
import { useDeviceStore } from "../stores/deviceStore";
import { useEventStream } from "../hooks/useEventStream";
import { useTranslation } from "react-i18next";
import { CommandTracker } from "./CommandTracker";
import { ChangePassword } from "./ChangePassword";
import { ViewerOnboarding } from "./ViewerOnboarding";
import {
  LayoutDashboard, Tablet, Terminal, Radio, Users, ClipboardList, FileText, Package, Repeat, FolderTree,
  LogOut, Moon, Sun, Globe, Bell, Wifi, WifiOff, Lock, Briefcase, BellRing, ClipboardCheck, Settings, ScrollText,
  Wrench, Trash2,
} from "lucide-react";
import { useState, useEffect, type ReactNode } from "react";

interface NavItem {
  path: string;
  labelKey: string;
  icon: ReactNode;
  module?: string;
  minLevel?: string;
  sysAdmin?: boolean;
}

/** 左側圖示列的一個「模組」；底下的 items 會顯示在第二欄子選單。 */
interface NavModule {
  id: string;
  /** 圖示列上的短標籤（i18n key） */
  railKey: string;
  icon: ReactNode;
  /** 第二欄子選單的標題（i18n key） */
  titleKey: string;
  module?: string;
  sysAdmin?: boolean;
  items: NavItem[];
}

const navModules: NavModule[] = [
  {
    id: "overview", railKey: "rail.overview", titleKey: "nav.dashboard", icon: <LayoutDashboard size={19} />,
    items: [{ path: "/dashboard", labelKey: "nav.dashboard", icon: <LayoutDashboard size={16} /> }],
  },
  {
    id: "mdm", railKey: "rail.mdm", titleKey: "nav.group_mdm", icon: <Tablet size={19} />, module: "mdm",
    items: [
      { path: "/mdm/devices", labelKey: "nav.devices", icon: <Tablet size={16} />, module: "mdm" },
      { path: "/mdm/commands", labelKey: "nav.commands", icon: <Terminal size={16} />, module: "mdm", minLevel: "operator" },
      { path: "/mdm/apps", labelKey: "nav.apps", icon: <Package size={16} />, module: "mdm", minLevel: "operator" },
      { path: "/mdm/profiles", labelKey: "nav.profiles", icon: <FileText size={16} />, module: "mdm", minLevel: "operator" },
      { path: "/mdm/events", labelKey: "nav.events", icon: <Radio size={16} />, module: "mdm" },
      { path: "/mdm/dep-templates", labelKey: "nav.depTemplates", icon: <ScrollText size={16} />, module: "mdm", minLevel: "operator" },
    ],
  },
  {
    id: "asset", railKey: "rail.asset", titleKey: "nav.group_asset", icon: <Briefcase size={19} />, module: "asset",
    items: [
      { path: "/asset/list", labelKey: "nav.assets", icon: <Briefcase size={16} />, module: "asset" },
      { path: "/asset/categories", labelKey: "nav.categories", icon: <FolderTree size={16} />, module: "asset" },
      { path: "/asset/inventory", labelKey: "nav.inventory", icon: <ClipboardCheck size={16} />, module: "asset", minLevel: "operator" },
    ],
  },
  {
    id: "rental", railKey: "rail.rental", titleKey: "nav.group_rental", icon: <Repeat size={19} />, module: "rental",
    items: [
      { path: "/rental/list", labelKey: "nav.rentals", icon: <Repeat size={16} />, module: "rental" },
      { path: "/rental/notifications", labelKey: "nav.notifications", icon: <BellRing size={16} />, module: "rental", minLevel: "approver" },
    ],
  },
  {
    id: "maintenance", railKey: "rail.maintenance", titleKey: "nav.group_maintenance", icon: <Wrench size={19} />, module: "maintenance",
    items: [{ path: "/maintenance/list", labelKey: "nav.maintenanceRequests", icon: <Wrench size={16} />, module: "maintenance" }],
  },
  {
    id: "disposal", railKey: "rail.disposal", titleKey: "nav.group_disposal", icon: <Trash2 size={19} />, module: "disposal",
    items: [{ path: "/disposal/list", labelKey: "nav.disposalRequests", icon: <Trash2 size={16} />, module: "disposal" }],
  },
  {
    id: "admin", railKey: "rail.admin", titleKey: "nav.group_admin", icon: <Settings size={19} />, sysAdmin: true,
    items: [
      { path: "/admin/users", labelKey: "nav.users", icon: <Users size={16} />, sysAdmin: true },
      { path: "/admin/audit", labelKey: "nav.audit", icon: <ClipboardList size={16} />, sysAdmin: true },
      { path: "/admin/settings", labelKey: "nav.settings", icon: <Settings size={16} />, sysAdmin: true },
    ],
  },
];

const levelOrder: Record<string, number> = {
  none: 0, viewer: 1, requester: 2, operator: 3, approver: 4, manager: 5,
};

const languages = [
  { code: "zh-TW", label: "繁體中文" },
  { code: "en", label: "English" },
];

function useNavFilter() {
  const { user, modulePermissions } = useAuthStore();
  const isSysAdmin = user?.system_role === "sys_admin" || user?.role === "admin";

  function hasModuleAccess(module?: string, minLevel?: string) {
    if (!module) return true;
    if (isSysAdmin) return true;
    const level = modulePermissions[module] || "none";
    const required = minLevel || "viewer";
    return (levelOrder[level] ?? 0) >= (levelOrder[required] ?? 0);
  }

  const filtered: NavModule[] = [];
  for (const mod of navModules) {
    if (mod.sysAdmin && !isSysAdmin) continue;
    if (mod.module && !hasModuleAccess(mod.module)) continue;
    const visibleItems = mod.items.filter((item) => {
      if (item.sysAdmin && !isSysAdmin) return false;
      return hasModuleAccess(item.module, item.minLevel);
    });
    if (visibleItems.length > 0) filtered.push({ ...mod, items: visibleItems });
  }
  return filtered;
}

export function Layout() {
  const { user, logout } = useAuthStore();
  // Individual selectors, not a whole-store destructure: Layout wraps every
  // page via <Outlet/>, and the event store's `events` array is appended to
  // on every single incoming MDM event. Selecting only the fields this
  // component reads keeps Layout (and the AG Grid under it) from re-rendering
  // on every event.
  const streaming = useEventStore((s) => s.streaming);
  const setStreaming = useEventStore((s) => s.setStreaming);
  const unreadCount = useEventStore((s) => s.unreadCount);
  const markAllRead = useEventStore((s) => s.markAllRead);
  const trackedCommands = useEventStore((s) => s.trackedCommands);
  const deviceTotal = useDeviceStore((s) => s.total);
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    (localStorage.getItem("theme") as "light" | "dark") || "light"
  );
  const [showTracker, setShowTracker] = useState(false);
  const [showChangePw, setShowChangePw] = useState(false);

  const modules = useNavFilter();

  // Start the gRPC event stream
  useEventStream();

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("theme", theme);
  }, [theme]);

  const toggleTheme = () => setTheme(theme === "light" ? "dark" : "light");
  const switchLang = (code: string) => { i18n.changeLanguage(code); localStorage.setItem("lang", code); };

  const activeModule =
    modules.find((m) => m.items.some((i) => location.pathname.startsWith(i.path))) ?? modules[0];
  const currentItem = activeModule?.items.find((i) => location.pathname.startsWith(i.path));
  const showContext = !!activeModule && activeModule.items.length > 1;
  const pendingCommands = trackedCommands.filter((c) => c.status === "sent").length;
  const badge = pendingCommands > 0 ? pendingCommands : unreadCount;
  const initial = (user?.display_name || user?.username || "U")[0].toUpperCase();

  const itemCount = (path: string) => (path === "/mdm/devices" && deviceTotal > 0 ? deviceTotal : undefined);

  return (
    <>
      <div className="flex min-h-screen bg-base-200 text-base-content">
        {/* 1) 模組圖示列 */}
        <nav
          className="w-[68px] flex-none sticky top-0 h-screen bg-[#1a1917] flex flex-col items-center py-4 gap-1.5 z-30"
          data-tour="nav-sidebar"
        >
          <Link to="/dashboard" className="w-9 h-9 rounded-[10px] bg-[#6d66f0] text-white flex items-center justify-center font-bold text-[17px] num mb-[18px]">M</Link>
          {modules.map((m) => {
            const active = m.id === activeModule?.id;
            return (
              <Link
                key={m.id}
                to={m.items[0].path}
                title={t(m.titleKey)}
                className={`w-[52px] py-2 rounded-[10px] flex flex-col items-center gap-1 text-[10.5px] transition-colors ${
                  active ? "bg-[#2b2926] text-[#efece6]" : "text-[#8f8a81] hover:text-[#efece6]"
                }`}
              >
                {m.icon}
                {t(m.railKey)}
              </Link>
            );
          })}
          <div className="flex-1" />
          <div className="dropdown dropdown-top">
            <div tabIndex={0} role="button" className="w-8 h-8 rounded-full bg-[#3a3833] text-[#efece6] flex items-center justify-center text-xs font-bold cursor-pointer">
              {initial}
            </div>
            <ul tabIndex={0} className="dropdown-content menu bg-base-100 text-base-content rounded-box z-50 w-56 p-2 shadow-lg border border-base-300 ml-2">
              <li className="menu-title normal-case">
                <div className="text-sm font-medium text-base-content">{user?.display_name || user?.username}</div>
                <div className="text-xs opacity-60">{user?.system_role === "sys_admin" ? "sys_admin" : user?.role}</div>
              </li>
              <li><button onClick={() => setShowChangePw(true)}><Lock size={16} />{t("changePassword.title")}</button></li>
              <li><button onClick={logout} className="text-error"><LogOut size={16} />{t("common.logout")}</button></li>
            </ul>
          </div>
        </nav>

        {/* 2) 當前模組的子選單 */}
        {showContext && activeModule && (
          <aside className="hidden lg:flex w-[220px] flex-none sticky top-0 h-screen bg-base-100 border-r border-base-300 px-3.5 py-6 flex-col gap-5">
            <div className="text-lg font-bold px-2">{t(activeModule.railKey)}</div>
            <ul className="flex flex-col gap-0.5">
              {activeModule.items.map((item) => {
                const active = location.pathname.startsWith(item.path);
                const count = itemCount(item.path);
                return (
                  <li key={item.path}>
                    <Link
                      to={item.path}
                      className={`h-[34px] flex items-center justify-between px-2.5 rounded-lg text-sm transition-colors ${
                        active ? "bg-base-200 font-medium" : "text-base-content/70 hover:bg-base-200/60"
                      }`}
                    >
                      <span className="flex items-center gap-2">{item.icon}{t(item.labelKey)}</span>
                      {count !== undefined && <span className="num text-xs opacity-50">{count}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}

        {/* 3) 主內容 */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="h-14 flex-none flex items-center gap-2 px-6 lg:px-9">
            <div className="flex-1 text-[13px] text-base-content/50 flex items-center gap-2">
              {activeModule && activeModule.items.length > 1 && <span>{t(activeModule.titleKey)}</span>}
              {activeModule && activeModule.items.length > 1 && <span>/</span>}
              <span className="text-base-content font-medium">{currentItem ? t(currentItem.labelKey) : t("app.name")}</span>
            </div>
            <button
              onClick={() => setStreaming(!streaming)}
              className={`h-7 px-2.5 rounded-full flex items-center gap-1.5 text-xs font-medium ${
                streaming ? "bg-success/15 text-success" : "bg-base-300/60 text-base-content/50"
              }`}
              title={streaming ? t("stream.on") : t("stream.off")}
            >
              {streaming ? <Wifi size={13} /> : <WifiOff size={13} />}
              {streaming ? t("stream.on") : t("stream.off")}
            </button>
            <button className="btn btn-ghost btn-square btn-sm" onClick={() => { setShowTracker(true); markAllRead(); }}>
              <div className="indicator">
                <Bell size={18} />
                {badge > 0 && (
                  <span className="indicator-item badge badge-xs badge-error">{badge > 99 ? "99+" : badge}</span>
                )}
              </div>
            </button>
            <div className="dropdown dropdown-end">
              <div tabIndex={0} role="button" className="btn btn-ghost btn-square btn-sm"><Globe size={18} /></div>
              <ul tabIndex={0} className="dropdown-content menu bg-base-100 rounded-box z-10 w-40 p-2 shadow-lg border border-base-300">
                {languages.map((lang) => (
                  <li key={lang.code}><button onClick={() => switchLang(lang.code)} className={i18n.language === lang.code ? "menu-active" : ""}>{lang.label}</button></li>
                ))}
              </ul>
            </div>
            <button className="btn btn-ghost btn-square btn-sm" onClick={toggleTheme}>
              {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
            </button>
          </header>
          <main className="flex-1 px-6 lg:px-9 pb-9 pt-2 overflow-auto"><Outlet /></main>
        </div>
      </div>
      <CommandTracker open={showTracker} onClose={() => setShowTracker(false)} />
      <ChangePassword open={showChangePw} onClose={() => setShowChangePw(false)} />
      <ViewerOnboarding />
    </>
  );
}
