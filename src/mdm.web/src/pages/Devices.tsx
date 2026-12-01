import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuthStore } from "../stores/authStore";
import { useDeviceStore, type DeviceRow } from "../stores/deviceStore";
import { useTranslation } from "react-i18next";
import { useDialog } from "../components/DialogProvider";
import { Link, useNavigate } from "react-router";
import {
  Search, RefreshCw, Info, X, Filter, Download, Cloud, Zap, LayoutGrid, List, Check, Tablet, Laptop,
  Lock, RotateCw, Bell, Terminal, ArrowRight, ChevronDown,
} from "lucide-react";
import { useEventStore } from "../stores/eventStore";
import type { ColDef, ICellRendererParams, RowSelectionOptions } from "ag-grid-enterprise";
import apiClient from "../lib/apiClient";
import { DataGrid } from "../components/DataGrid";

const ASSET_STATUS_CONFIG: Record<string, { label: string; badge: string }> = {
  available:    { label: "可用",   badge: "badge-success" },
  rented:       { label: "借出",   badge: "badge-warning" },
  faulty:       { label: "故障",   badge: "badge-error" },
  repairing:    { label: "維修中", badge: "badge-info" },
  lost:         { label: "遺失",   badge: "badge-error" },
  retired:      { label: "報廢",   badge: "badge-ghost" },
  transferred:  { label: "移撥",   badge: "badge-ghost" },
};

const STATUS_PILL: Record<string, string> = {
  available: "bg-success/12 text-success",
  rented: "bg-warning/15 text-warning",
  faulty: "bg-error/12 text-error",
  repairing: "bg-info/15 text-info",
  lost: "bg-error/12 text-error",
  retired: "bg-base-200 text-base-content/50",
  transferred: "bg-base-200 text-base-content/50",
};

const DAY_MS = 24 * 60 * 60 * 1000;

function relativeTime(iso?: string) {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 0 || isNaN(diff)) return "—";
  const m = Math.floor(diff / 60000);
  if (m < 1) return "剛剛";
  if (m < 60) return `${m} 分鐘前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小時前`;
  return `${Math.floor(h / 24)} 天前`;
}

const isOnline = (d: DeviceRow) => !!d.last_seen && Date.now() - new Date(d.last_seen).getTime() < DAY_MS;
const needsAttention = (d: DeviceRow) =>
  d.asset_status === "faulty" || d.asset_status === "lost" || d.is_lost_mode ||
  (d.enrollment_status === "enrolled" && !!d.last_seen && Date.now() - new Date(d.last_seen).getTime() > 7 * DAY_MS);
const isLaptop = (d: DeviceRow) => /mac/i.test(d.model || "");

type QuickFilter = "all" | "online" | "offline" | "rented" | "attention";

/** 底部指令列可以直接執行的指令（不需額外參數）；更多指令到指令中心。 */
const DOCK_COMMANDS = [
  { method: "lockDevice", label: "鎖定", icon: <Lock size={15} /> },
  { method: "sendPush", label: "推播", icon: <Bell size={15} /> },
  { method: "restartDevice", label: "重新啟動", icon: <RotateCw size={15} /> },
  { method: "getDeviceInfo", label: "裝置資訊", icon: <Info size={15} /> },
] as const;

interface CategoryOption { id: string; name: string; level: number; parent_id: string | null; }
interface UserOption { id: string; username: string; display_name: string; }

export function Devices() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const { clients, user } = useAuthStore();
  const isAdmin = user?.role === "admin";
  const {
    devices, total, loading, filters,
    setFilter, clearFilters, loadDevices,
    selected, setSelected,
  } = useDeviceStore();
  const navigate = useNavigate();
  const [syncing, setSyncing] = useState(false);
  const [syncingInfo, setSyncingInfo] = useState(false);
  const [syncingDEP, setSyncingDEP] = useState(false);
  const [applyingDEP, setApplyingDEP] = useState(false);
  const [view, setView] = useState<"grid" | "list">(() => (localStorage.getItem("devices.view") as "grid" | "list") || "grid");
  const [quick, setQuick] = useState<QuickFilter>("all");
  const [dockCmd, setDockCmd] = useState<(typeof DOCK_COMMANDS)[number]["method"]>("lockDevice");
  const [running, setRunning] = useState(false);
  const trackCommand = useEventStore((s) => s.trackCommand);
  const toggleSelect = useDeviceStore((s) => s.toggleSelect);
  const clearSelection = useDeviceStore((s) => s.clearSelection);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);

  // Load filter options
  useEffect(() => {
    apiClient.get("/api/categories").then(({ data }) => setCategories(data.categories || [])).catch(() => {});
    apiClient.get("/api/users-list").then(({ data }) => setUsers(data.users || [])).catch(() => {});
  }, []);

  // Initial load
  useEffect(() => { loadDevices(); }, []);

  const handleSync = async () => {
    if (!clients) return;
    setSyncing(true);
    try {
      const resp = await clients.device.syncDevices({});
      await dialog.success(t("devices.syncSuccess", { count: resp.syncedCount }));
      loadDevices();
    } catch (err) {
      await dialog.error(t("devices.syncFailed") + ": " + (err instanceof Error ? err.message : ""));
    } finally { setSyncing(false); }
  };

  const handleSyncInfo = async () => {
    setSyncingInfo(true);
    try {
      const { data } = await apiClient.post("/api/sync-device-info");
      await dialog.success(t("assets.syncInfo") + `: ${data.count} devices`);
    } catch (err) {
      await dialog.error("Sync failed: " + (err instanceof Error ? err.message : ""));
    } finally { setSyncingInfo(false); }
  };

  // Trigger MicroMDM's DEP sync (pulls fresh assignments from Apple). Useful
  // when an admin just registered a new Mac in ABM and doesn't want to wait
  // for the next scheduled sync.
  const handleSyncDEP = async () => {
    if (!clients) return;
    setSyncingDEP(true);
    try {
      await clients.device.syncDEPDevices({});
      await dialog.success("已觸發 DEP 同步，MicroMDM 正在跟 Apple 拉資料，請稍候幾秒再按「同步」更新清單。");
    } catch (err) {
      await dialog.error("DEP 同步失敗：" + (err instanceof Error ? err.message : ""));
    } finally {
      setSyncingDEP(false);
    }
  };

  // Run the DEP profile auto-assigner one cycle right now. Equivalent to
  // waiting for the next scheduler tick but immediate. Server returns 503
  // if DEP_AUTO_ASSIGN=false (then there's nothing to trigger).
  const handleApplyDEP = async () => {
    setApplyingDEP(true);
    try {
      const { data } = await apiClient.post("/api/dep/apply-now");
      const lines: string[] = [
        `ABM 裝置總數：${data.abm_total}`,
        `✅ 套用成功：${data.applied}`,
        `⏭️ 已跳過（已套用過）：${data.already_known}`,
        `⚠️ 模板缺少或未知型號：${data.skipped}`,
        `❌ 錯誤：${data.errors}`,
      ];
      if (data.applied === 0 && data.already_known > 0) {
        lines.push("", "所有裝置均已套用過，若需強制重試請用「強制重試」功能。");
      }
      await dialog.success(lines.join("\n"));
    } catch (err: unknown) {
      let detail = "";
      if (err && typeof err === "object" && "response" in err) {
        const resp = (err as { response?: { status?: number; data?: { error?: string } } }).response;
        if (resp?.data?.error) detail = resp.data.error;
        else if (resp?.status) detail = `HTTP ${resp.status}`;
      } else if (err instanceof Error) {
        detail = err.message;
      }
      await dialog.error("立即套用失敗：" + (detail || "(未知)"));
    } finally {
      setApplyingDEP(false);
    }
  };

  const handleDEPRetry = useCallback(async (serial: string) => {
    try {
      const { data } = await apiClient.post("/api/dep/retry", { serial });
      const lines: string[] = [
        `序號 ${serial} 已清除舊記錄並立即重試`,
        `✅ 套用成功：${data.applied}`,
        `⚠️ 模板缺少或未知型號：${data.skipped}`,
        `❌ 錯誤：${data.errors}`,
      ];
      await dialog.success(lines.join("\n"));
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { error?: string } } })?.response?.data;
      await dialog.error("強制重試失敗：" + (resp?.error || (err instanceof Error ? err.message : "(未知)")));
    }
  }, [dialog]);

  // Build category options with indentation
  const categoryOptions = categories.map((c) => ({
    ...c,
    label: "\u00A0\u00A0".repeat(c.level) + c.name,
  }));

  const hasFilters = filters.categoryId || filters.custodianId;

  const rowSelection = useMemo<RowSelectionOptions<DeviceRow>>(() => ({
    mode: "multiRow",
    checkboxes: true,
    headerCheckbox: true,
    enableClickSelection: false,
  }), []);

  const columnDefs = useMemo<ColDef<DeviceRow>[]>(() => [
    {
      headerName: "財產編號",
      field: "asset_number",
      minWidth: 160,
      cellRenderer: (p: ICellRendererParams<DeviceRow>) =>
        <div className="font-medium text-primary">{p.value || p.data?.device_name || "-"}</div>,
    },
    { headerName: t("devices.serial"), field: "serial_number", width: 160, cellClass: "font-mono text-xs" },
    {
      headerName: "分類",
      field: "category_name",
      width: 140,
      cellRenderer: (p: ICellRendererParams<DeviceRow>) =>
        p.value
          ? <span className="badge badge-ghost badge-sm">{p.value}</span>
          : <span className="opacity-30">-</span>,
    },
    {
      headerName: "保管人 / 持有人 / 狀態",
      field: "custodian_name",
      width: 200,
      cellRenderer: (p: ICellRendererParams<DeviceRow>) => {
        const row = p.data;
        if (!row) return <span className="opacity-30">-</span>;
        const st = ASSET_STATUS_CONFIG[row.asset_status] || ASSET_STATUS_CONFIG.available;
        return (
          <div className="flex flex-col justify-center gap-0.5 leading-tight py-1">
            <div className="text-xs font-medium">{row.custodian_name || "-"}</div>
            {row.current_holder_name && row.current_holder_name !== row.custodian_name && (
              <div className="text-xs opacity-60">{row.current_holder_name}</div>
            )}
            <span className={`badge badge-xs ${st.badge} w-fit`}>{st.label}</span>
          </div>
        );
      },
    },
    { headerName: t("devices.model"), field: "model", width: 140, cellClass: "text-sm opacity-70", valueFormatter: (p) => p.value || "-" },
    { headerName: t("devices.os"), field: "os_version", width: 140, cellClass: "text-sm", valueFormatter: (p) => p.value || "-" },
    {
      headerName: t("devices.lastSeen"),
      field: "last_seen",
      width: 180,
      cellClass: "text-sm opacity-70",
      valueFormatter: (p) => p.value ? new Date(p.value as string).toLocaleString() : "-",
    },
    {
      headerName: t("common.status"),
      field: "enrollment_status",
      width: 120,
      cellRenderer: (p: ICellRendererParams<DeviceRow>) =>
        <span className={`badge badge-sm ${p.value === "enrolled" ? "badge-success" : "badge-ghost"}`}>{p.value}</span>,
    },
    ...(user?.system_role === "sys_admin" || user?.role === "admin" ? [{
      headerName: "DEP",
      colId: "dep_retry",
      width: 90,
      sortable: false,
      filter: false,
      cellRenderer: (p: ICellRendererParams<DeviceRow>) => {
        const serial = p.data?.serial_number;
        if (!serial) return null;
        return (
          <button
            onClick={() => handleDEPRetry(serial)}
            className="btn btn-ghost btn-xs text-warning"
            title="強制重試 DEP profile 套用"
          >
            重試
          </button>
        );
      },
    }] as ColDef<DeviceRow>[] : []),
  ], [t, user, handleDEPRetry]);

  const setViewMode = (v: "grid" | "list") => { setView(v); localStorage.setItem("devices.view", v); };

  const counts = useMemo(() => ({
    all: devices.length,
    online: devices.filter(isOnline).length,
    offline: devices.filter((d) => !isOnline(d)).length,
    rented: devices.filter((d) => d.asset_status === "rented").length,
    attention: devices.filter(needsAttention).length,
  }), [devices]);

  const shown = useMemo(() => {
    switch (quick) {
      case "online": return devices.filter(isOnline);
      case "offline": return devices.filter((d) => !isOnline(d));
      case "rented": return devices.filter((d) => d.asset_status === "rented");
      case "attention": return devices.filter(needsAttention);
      default: return devices;
    }
  }, [devices, quick]);

  const selectedRows = useMemo(() => devices.filter((d) => selected.has(d.udid)), [devices, selected]);
  const selOnline = selectedRows.filter(isOnline).length;

  const runDock = async () => {
    if (!clients || selected.size === 0) return;
    const spec = DOCK_COMMANDS.find((c) => c.method === dockCmd)!;
    setRunning(true);
    try {
      const udids = Array.from(selected);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const resp = await clients.command[dockCmd]({ udids });
      trackCommand(spec.label, udids, resp.commandUuid);
      await dialog.success(`已對 ${udids.length} 台送出「${spec.label}」，可在右上角鈴鐺追蹤進度。`);
      clearSelection();
    } catch (err) {
      await dialog.error(`${spec.label}失敗：` + (err instanceof Error ? err.message : ""));
    } finally { setRunning(false); }
  };

  const chips: { key: QuickFilter; label: string; dot: string }[] = [
    { key: "all", label: "全部", dot: "bg-base-content" },
    { key: "online", label: "在線", dot: "bg-success" },
    { key: "offline", label: "離線", dot: "bg-warning" },
    { key: "rented", label: "借出中", dot: "bg-primary" },
    { key: "attention", label: "需注意", dot: "bg-error" },
  ];

  const batteryColor = (n: number) => (n > 0 && n < 20 ? "bg-error" : "bg-base-content/60");

  return (
    <div className="space-y-5 pb-24">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[26px] font-bold">所有裝置</h1>
          <span className="num text-[15px] text-base-content/50">{total}</span>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <label className="input input-bordered h-9 flex items-center gap-2 w-60 bg-base-100" data-tour="device-search">
            <Search size={15} className="opacity-50" />
            <input
              type="text"
              placeholder="搜尋裝置、保管人…"
              value={filters.search}
              onChange={(e) => setFilter("search", e.target.value)}
              className="grow min-w-0"
            />
          </label>
          <div className="h-9 p-[3px] border border-base-300 rounded-[10px] flex gap-0.5 bg-base-100">
            <button onClick={() => setViewMode("grid")} className={`w-[30px] rounded-[7px] flex items-center justify-center ${view === "grid" ? "bg-base-300" : "opacity-50"}`} title="卡片"><LayoutGrid size={15} /></button>
            <button onClick={() => setViewMode("list")} className={`w-[30px] rounded-[7px] flex items-center justify-center ${view === "list" ? "bg-base-300" : "opacity-50"}`} title="列表"><List size={15} /></button>
          </div>
          {isAdmin && (
            <div className="dropdown dropdown-end">
              <div tabIndex={0} role="button" className="btn btn-outline border-base-300 h-9 min-h-9 px-3 gap-1.5 font-normal">
                <Cloud size={15} />DEP<ChevronDown size={14} className="opacity-50" />
              </div>
              <ul tabIndex={0} className="dropdown-content menu bg-base-100 rounded-box z-20 w-64 p-2 shadow-lg border border-base-300">
                <li><button onClick={handleSyncDEP} disabled={syncingDEP}>
                  {syncingDEP ? <span className="loading loading-spinner loading-xs" /> : <Cloud size={14} />}從 ABM 同步 DEP
                </button></li>
                <li><button onClick={handleApplyDEP} disabled={applyingDEP}>
                  {applyingDEP ? <span className="loading loading-spinner loading-xs" /> : <Zap size={14} />}立即套用 DEP profile
                </button></li>
              </ul>
            </div>
          )}
          <button onClick={handleSyncInfo} disabled={syncingInfo} className="btn btn-outline border-base-300 h-9 min-h-9 px-3 gap-1.5 font-normal" title={t("assets.syncInfo")}>
            {syncingInfo ? <span className="loading loading-spinner loading-xs" /> : <Info size={15} />}
          </button>
          <button onClick={() => window.open("/api/assets-export", "_blank")} className="btn btn-outline border-base-300 h-9 min-h-9 w-9 p-0" title="匯出 Excel">
            <Download size={15} />
          </button>
          <button onClick={handleSync} disabled={syncing} className="btn btn-primary h-9 min-h-9 px-4 gap-1.5">
            {syncing ? <span className="loading loading-spinner loading-xs" /> : <RefreshCw size={15} />}
            {t("devices.sync")}
          </button>
        </div>
      </div>

      {/* Chips + filters */}
      <div className="flex flex-wrap gap-2 items-center text-[13px]">
        {chips.map((c) => {
          const active = quick === c.key;
          return (
            <button
              key={c.key}
              onClick={() => setQuick(c.key)}
              className={`h-[30px] px-3 rounded-full flex items-center gap-[7px] border transition-colors ${
                active ? "bg-neutral text-neutral-content border-neutral" : "border-base-300 text-base-content/70 hover:bg-base-100"
              }`}
            >
              <span className={`w-[7px] h-[7px] rounded-full ${c.dot}`} />
              {c.label}
              <span className="num text-xs opacity-70">{counts[c.key]}</span>
            </button>
          );
        })}
        <span className="w-px h-5 bg-base-300 mx-1" />
        <Filter size={14} className="opacity-40" />
        <select value={filters.categoryId} onChange={(e) => setFilter("categoryId", e.target.value)} className="select select-bordered select-sm bg-base-100">
          <option value="">全部分類</option>
          {categoryOptions.map((c) => (<option key={c.id} value={c.id}>{c.label}</option>))}
        </select>
        <select value={filters.custodianId} onChange={(e) => setFilter("custodianId", e.target.value)} className="select select-bordered select-sm bg-base-100">
          <option value="">全部保管人</option>
          {users.map((u) => (<option key={u.id} value={u.id}>{u.display_name || u.username}</option>))}
        </select>
        {hasFilters && (
          <button onClick={clearFilters} className="btn btn-ghost btn-sm gap-1"><X size={14} /> 清除篩選</button>
        )}
      </div>

      {view === "grid" ? (
        <div data-tour="device-table">
          {loading && devices.length === 0 && <div className="py-16 flex justify-center"><span className="loading loading-spinner loading-lg" /></div>}
          {!loading && shown.length === 0 && <div className="fleet-card py-16 text-center text-base-content/50">{t("devices.noDevices")}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5">
            {shown.map((d) => {
              const sel = selected.has(d.udid);
              const st = ASSET_STATUS_CONFIG[d.asset_status] || ASSET_STATUS_CONFIG.available;
              const who = d.current_holder_name || d.custodian_name || "—";
              const online = isOnline(d);
              const bat = d.battery_level > 0 ? Math.round(d.battery_level * (d.battery_level <= 1 ? 100 : 1)) : 0;
              return (
                <div
                  key={d.udid}
                  onDoubleClick={() => navigate(`/mdm/devices/${d.udid}`)}
                  className={`bg-base-100 rounded-[14px] p-4 flex flex-col gap-3 border-[1.5px] transition-colors cursor-default ${sel ? "border-primary" : "border-base-300"}`}
                >
                  <div className="flex justify-between items-start">
                    <div className="w-[38px] h-[38px] rounded-[10px] bg-base-200 flex items-center justify-center text-base-content/70">
                      {isLaptop(d) ? <Laptop size={19} /> : <Tablet size={19} />}
                    </div>
                    <button
                      onClick={() => toggleSelect(d.udid)}
                      className={`w-5 h-5 rounded-full border-[1.5px] flex items-center justify-center text-white ${sel ? "bg-primary border-primary" : "border-base-content/25"}`}
                      aria-label="選取"
                    >
                      {sel && <Check size={12} />}
                    </button>
                  </div>
                  <Link to={`/mdm/devices/${d.udid}`} className="leading-snug block">
                    <div className="num text-[15px] font-medium text-primary hover:underline">{d.asset_number || d.device_name || d.serial_number}</div>
                    <div className="text-[12.5px] text-base-content/55 truncate">{d.model || "—"}{d.os_version ? ` · ${d.os_version}` : ""}</div>
                  </Link>
                  <div className="flex items-center gap-2 text-[13px]">
                    <div className="w-[22px] h-[22px] rounded-full bg-base-200 flex items-center justify-center text-[10.5px] flex-none">{who[0]}</div>
                    <span className="flex-1 truncate">{who}</span>
                    <span className={`text-[11.5px] px-2 py-0.5 rounded-full flex-none ${STATUS_PILL[d.asset_status] || STATUS_PILL.available}`}>{st.label}</span>
                  </div>
                  <div className="flex items-center gap-2.5 text-xs text-base-content/55 border-t border-base-300 pt-2.5">
                    <span className="flex items-center gap-1.5 flex-1">
                      <span className={`w-[7px] h-[7px] rounded-full ${online ? "bg-success" : "bg-warning"}`} />{relativeTime(d.last_seen)}
                    </span>
                    {bat > 0 && (
                      <span className="flex items-center gap-1.5">
                        <span className="w-[22px] h-2 rounded-[2px] border border-base-content/40 p-px flex">
                          <span className={`rounded-[1px] ${batteryColor(bat)}`} style={{ width: `${Math.min(bat, 100)}%` }} />
                        </span>
                        <span className="num">{bat}%</span>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="card bg-base-100 p-2" data-tour="device-table">
          <DataGrid<DeviceRow>
            rowData={shown}
            columnDefs={columnDefs}
            loading={loading}
            rowHeight={60}
            rowSelection={rowSelection}
            getRowId={(p) => p.data.udid}
            overlayNoRowsTemplate={`<span class="opacity-50">${t("devices.noDevices")}</span>`}
            onSelectionChanged={(e) => {
              const udids = e.api.getSelectedRows().map((r) => r.udid);
              setSelected(udids);
            }}
            onRowDoubleClicked={(e) => {
              if (e.data) navigate(`/mdm/devices/${e.data.udid}`);
            }}
          />
        </div>
      )}

      {/* 底部指令列：先選指令，確認後才執行 */}
      {selected.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-neutral text-neutral-content rounded-2xl pl-[18px] pr-2.5 py-2.5 flex items-center gap-3.5 shadow-2xl whitespace-nowrap max-w-[96vw] overflow-x-auto">
          <div className="leading-tight">
            <div className="font-bold text-sm">已選 {selected.size} 台</div>
            <div className="text-[11.5px] opacity-60">{selOnline} 台在線 · {selected.size - selOnline} 台離線（排入佇列）</div>
          </div>
          <div className="w-px h-[30px] bg-neutral-content/25" />
          <div className="flex gap-1 text-[13px]">
            {DOCK_COMMANDS.map((c) => (
              <button
                key={c.method}
                onClick={() => setDockCmd(c.method)}
                className={`h-9 px-[11px] rounded-[10px] flex items-center gap-1.5 ${dockCmd === c.method ? "bg-base-100/20 text-neutral-content" : "text-neutral-content/70 hover:bg-base-100/10"}`}
              >
                {c.icon}{c.label}
              </button>
            ))}
            <Link to={`/mdm/commands?udids=${Array.from(selected).join(",")}`} className="h-9 px-[11px] rounded-[10px] flex items-center gap-1.5 text-neutral-content/70 hover:bg-base-100/10">
              <Terminal size={15} />更多
            </Link>
          </div>
          <button onClick={runDock} disabled={running} className="h-9 px-4 bg-primary text-primary-content rounded-[10px] flex items-center gap-1.5 text-[13px] font-medium">
            {running ? <span className="loading loading-spinner loading-xs" /> : null}
            執行 · {DOCK_COMMANDS.find((c) => c.method === dockCmd)?.label}<ArrowRight size={14} />
          </button>
          <button onClick={clearSelection} className="w-8 h-8 flex items-center justify-center opacity-60 hover:opacity-100" aria-label="取消選取"><X size={16} /></button>
        </div>
      )}
    </div>
  );
}
