import { useState, useEffect, useMemo } from "react";
import { useAuthStore } from "../stores/authStore";
import { useEventStore } from "../stores/eventStore";
import { useModulePermission } from "../hooks/useModulePermission";
import { Link } from "react-router";
import { Terminal, Search, CircleCheck, CircleAlert, LogIn, Repeat, Wrench, Radio, RefreshCw } from "lucide-react";
import apiClient from "../lib/apiClient";
import type { Device } from "../gen/mdm/v1/device_pb";
import type { Rental } from "../lib/rentalTypes";

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;

const COLORS = {
  loaned: "#4f46e5",
  online: "#2f8f5b",
  offline: "#c58a1b",
  lost: "#c8493c",
  unenrolled: "#d9d5cc",
};

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function hm(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function relTime(d: Date) {
  const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (s < 60) return "剛剛";
  if (s < 3600) return `${Math.floor(s / 60)} 分`;
  if (s < 86400) return `${Math.floor(s / 3600)} 時`;
  return `${Math.floor(s / 86400)} 天`;
}

interface TodayRental {
  key: string;
  time: string;
  kind: "歸還" | "取件" | "逾期" | "已歸還";
  who: string;
  dev: string;
  sort: number;
}

const KIND_STYLE: Record<TodayRental["kind"], string> = {
  已歸還: "bg-success/10 text-success",
  歸還: "bg-base-200 text-base-content/70",
  取件: "bg-base-200 text-base-content/70",
  逾期: "bg-error/10 text-error",
};

export function Dashboard() {
  const { clients, user } = useAuthStore();
  // The dashboard is open to every signed-in user, so each block is shown (and
  // its API called) only when the user's module level allows it — the backend
  // refuses the rest anyway (device list: mdm viewer; rentals and maintenance
  // list: requester).
  const hasMdm = useModulePermission("mdm").canView;
  const hasRental = useModulePermission("rental").canRequest;
  const hasMaint = useModulePermission("maintenance").canRequest;
  const canSendCommands = useModulePermission("mdm").canOperate;
  const events = useEventStore((s) => s.events);
  const [devices, setDevices] = useState<Device[]>([]);
  const [rentals, setRentals] = useState<Rental[]>([]);
  const [pendingMaint, setPendingMaint] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    if (!clients) return;
    setLoading(true);
    try {
      const [dev, ren, mnt] = await Promise.all([
        hasMdm ? clients.device.listDevices({ pageSize: 500 }).catch((e) => { console.error("Failed to load devices:", e); return null; }) : null,
        hasRental ? apiClient.get("/api/rentals").catch(() => ({ data: { rentals: [] } })) : null,
        hasMaint ? apiClient.get("/api/maintenance-requests").catch(() => ({ data: { requests: [] } })) : null,
      ]);
      setDevices(dev?.devices ?? []);
      setRentals(ren?.data?.rentals ?? []);
      const reqs: { status: string }[] = mnt?.data?.requests ?? [];
      setPendingMaint(reqs.filter((r) => r.status === "pending" || r.status === "handler_signed").length);
    } catch (err) {
      console.error("Failed to load dashboard:", err);
    } finally {
      setLoading(false);
    }
  };

  // Reload when the permissions change too, so a level that arrives or is
  // revoked after first render neither leaves a block empty nor calls an API
  // the user can't use.
  useEffect(() => { load(); }, [clients, hasMdm, hasRental, hasMaint]);

  const stats = useMemo(() => {
    const now = Date.now();
    const loanedUdids = new Set(
      rentals.filter((r) => r.status === "active" && r.device_udid).map((r) => r.device_udid as string),
    );
    let loaned = 0, online = 0, offline = 0, lost = 0, unenrolled = 0;
    const waffle: string[] = [];
    const sorted = [...devices].sort((a, b) => {
      const rank = (d: Device) => (loanedUdids.has(d.udid) ? 0 : 1);
      return rank(a) - rank(b);
    });
    for (const d of sorted) {
      const seen = d.lastSeen ? d.lastSeen.toDate().getTime() : 0;
      if (d.enrollmentStatus !== "enrolled") { unenrolled++; waffle.push(COLORS.unenrolled); continue; }
      if (loanedUdids.has(d.udid)) { loaned++; waffle.push(COLORS.loaned); continue; }
      if (seen && now - seen < DAY) { online++; waffle.push(COLORS.online); }
      else if (seen && now - seen < WEEK) { offline++; waffle.push(COLORS.offline); }
      else { lost++; waffle.push(COLORS.lost); }
    }
    const enrolled = devices.filter((d) => d.enrollmentStatus === "enrolled");
    const online24 = enrolled.filter((d) => d.lastSeen && now - d.lastSeen.toDate().getTime() < DAY).length;
    const count = (pick: (d: Device) => string) => {
      const m: Record<string, number> = {};
      enrolled.forEach((d) => { const k = pick(d) || "Unknown"; m[k] = (m[k] || 0) + 1; });
      return Object.entries(m).sort((a, b) => b[1] - a[1]);
    };
    return {
      loaned, online, offline, lost, unenrolled, waffle, online24,
      enrolledCount: enrolled.length,
      os: count((d) => d.osVersion),
    };
  }, [devices, rentals]);

  const today = useMemo<TodayRental[]>(() => {
    const todayStr = ymd(new Date());
    const out: TodayRental[] = [];
    for (const r of rentals) {
      const who = r.borrower_name || "—";
      const dev = r.asset_number || r.device_name || r.asset_name || "—";
      const endIso = r.end_at || r.expected_return;
      const startIso = r.start_at || r.borrow_date;
      const endDay = endIso ? endIso.slice(0, 10) : "";
      const startDay = startIso ? startIso.slice(0, 10) : "";
      if (r.status === "active" || r.status === "pending_return") {
        if (endDay && endDay < todayStr) out.push({ key: r.id, time: r.end_at ? hm(r.end_at) : "逾期", kind: "逾期", who, dev, sort: 0 });
        else if (endDay === todayStr) out.push({ key: r.id, time: r.end_at ? hm(r.end_at) : "全天", kind: "歸還", who, dev, sort: r.end_at ? new Date(r.end_at).getTime() : 1e15 });
      } else if (r.status === "approved" && startDay === todayStr) {
        out.push({ key: r.id, time: r.start_at ? hm(r.start_at) : "全天", kind: "取件", who, dev, sort: r.start_at ? new Date(r.start_at).getTime() : 1e15 });
      } else if (r.status === "returned" && r.actual_return && r.actual_return.slice(0, 10) === todayStr) {
        out.push({ key: r.id, time: hm(r.actual_return), kind: "已歸還", who, dev, sort: new Date(r.actual_return).getTime() });
      }
    }
    return out.sort((a, b) => a.sort - b.sort);
  }, [rentals]);

  const dueCount = today.filter((t) => t.kind === "歸還" || t.kind === "逾期").length;
  const now = new Date();
  const dateText = `${now.getMonth() + 1} 月 ${now.getDate()} 日 週${"日一二三四五六"[now.getDay()]} · ${hm(now.toISOString())} 更新`;

  const attention: [string, string][] = [];
  if (hasRental && dueCount > 0) attention.push([`${dueCount} 筆租借到期`, "border-warning"]);
  if (hasMdm && stats.lost > 0) attention.push([`${stats.lost} 台裝置失聯超過一週`, "border-error"]);
  if (hasMaint && pendingMaint > 0) attention.push([`${pendingMaint} 筆維修待處理`, "border-primary"]);
  const hasOverdue = hasRental && today.some((t) => t.kind === "逾期");

  const legend = [
    ["借出中", stats.loaned, COLORS.loaned],
    ["在線可用", stats.online, COLORS.online],
    ["離線", stats.offline, COLORS.offline],
    ["失聯 > 7 天", stats.lost, COLORS.lost],
    ["未註冊", stats.unenrolled, COLORS.unenrolled],
  ] as const;

  const recent = events.slice(0, 7);
  const evIcon = (status: string) => {
    switch (status?.toLowerCase()) {
      case "acknowledged": return { Icon: CircleCheck, c: "text-success" };
      case "error": return { Icon: CircleAlert, c: "text-error" };
      default: return { Icon: LogIn, c: "text-base-content/50" };
    }
  };

  return (
    <div className="flex flex-col gap-9 pt-4 max-w-[1500px]">
      {/* 今日一句話 */}
      <div className="flex justify-between items-start gap-10 flex-wrap">
        <div>
          <div className="text-[13px] text-base-content/50 tracking-wider mb-3.5">{dateText}</div>
          <div className="text-[34px] md:text-[46px] font-bold leading-tight tracking-tight">
            {hasMdm ? (
              <>
                <span className="num">{loading ? "—" : devices.length}</span> 台裝置，
                <span className="num text-success">{loading ? "—" : stats.online24}</span> 台在線。
              </>
            ) : (
              <>歡迎回來，{user?.display_name || user?.username}。</>
            )}
          </div>
          <div className="text-lg md:text-[22px] text-base-content/55 mt-2.5 leading-relaxed">
            {attention.length === 0 ? (
              <>{hasMdm || hasRental || hasMaint ? "今天沒有需要特別處理的事項。" : "你的帳號尚未開通任何模組權限，請聯絡管理員。"}</>
            ) : (
              <>
                今天有{attention.map(([text, cls], i) => (
                  <span key={text}>{i > 0 && "，"}<b className={`text-base-content font-medium border-b-2 ${cls}`}>{text}</b></span>
                ))}。
              </>
            )}
          </div>
        </div>
        <div className="flex gap-2 pt-7" data-tour="quick-actions">
          <button onClick={load} className="btn btn-square btn-outline border-base-300" title="重新整理"><RefreshCw size={16} /></button>
          {hasMdm && <Link to="/mdm/devices" className="btn btn-square btn-outline border-base-300" title="搜尋裝置"><Search size={16} /></Link>}
          {canSendCommands && <Link to="/mdm/commands" className="btn bg-neutral text-neutral-content border-0 gap-2"><Terminal size={16} />傳送指令</Link>}
        </div>
      </div>

      {/* 今日租借 */}
      {hasRental && <section>
        <div className="flex justify-between items-baseline mb-3.5">
          <div className="text-[15px] font-bold">今日租借</div>
          <Link to="/rental/list" className="text-[13px] text-primary hover:underline">租借管理 →</Link>
        </div>
        {today.length === 0 ? (
          <div className="fleet-card p-6 text-sm text-base-content/50">今天沒有排定的取件或歸還。</div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
            {today.slice(0, 5).map((t) => (
              <div key={t.key} className={`fleet-card p-4 flex flex-col gap-2.5 ${t.kind === "逾期" ? "!border-error/40" : ""}`}>
                <div className="flex justify-between items-center">
                  <span className="num text-xl font-medium">{t.time}</span>
                  <span className={`text-[11.5px] px-2 py-0.5 rounded-full ${KIND_STYLE[t.kind]}`}>{t.kind}</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-[26px] h-[26px] rounded-full bg-base-200 flex items-center justify-center text-[11px] font-bold">{t.who[0]}</div>
                  <div className="leading-tight min-w-0">
                    <div className="text-sm font-medium truncate">{t.who}</div>
                    <div className="text-xs text-base-content/50 truncate">{t.dev}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>}

      {hasMdm && <div className="grid grid-cols-1 xl:grid-cols-[1.25fr_1fr_1fr] gap-5" data-tour="stats-cards">
        {/* 機隊全景 */}
        <div className="fleet-card p-6 flex flex-col gap-[18px]">
          <div className="flex justify-between items-baseline">
            <div className="text-[15px] font-bold">機隊全景</div>
            <span className="text-xs text-base-content/50">每格 = 1 台</span>
          </div>
          {loading ? (
            <div className="py-10 flex justify-center"><span className="loading loading-spinner" /></div>
          ) : (
            <div className="grid gap-1" style={{ gridTemplateColumns: "repeat(24, 1fr)" }}>
              {stats.waffle.map((c, i) => <div key={i} className="aspect-square rounded-[3px]" style={{ background: c }} />)}
            </div>
          )}
          <div className="flex gap-x-[18px] gap-y-2 flex-wrap text-[12.5px] text-base-content/55 mt-auto">
            {legend.map(([l, n, c]) => (
              <span key={l} className="flex items-center gap-1.5">
                <span className="w-[9px] h-[9px] rounded-sm" style={{ background: c }} />
                {l}<b className="num text-[13px] font-medium text-base-content">{n}</b>
              </span>
            ))}
          </div>
        </div>

        {/* 系統版本 */}
        <div className="fleet-card p-6 flex flex-col gap-1.5">
          <div className="text-[15px] font-bold mb-2.5">系統版本</div>
          {stats.os.length === 0 && <div className="text-sm text-base-content/50 py-4">尚無資料</div>}
          {stats.os.slice(0, 5).map(([v, n], i) => {
            const pct = stats.enrolledCount ? Math.round((n / stats.enrolledCount) * 100) : 0;
            const c = i === 0 || i === 1 ? "" : i === 2 ? "text-warning" : "text-error";
            return (
              <div key={v} className="flex items-baseline gap-3 py-2 border-b border-base-200 last:border-0">
                <span className={`num text-[30px] font-medium w-[76px] ${c}`}>{pct}%</span>
                <span className="text-sm flex-1 truncate">{v}</span>
                <span className="num text-[13px] text-base-content/50">{n} 台</span>
              </div>
            );
          })}
        </div>

        {/* 即時動態 */}
        <div className="fleet-card p-6 flex flex-col gap-0.5 overflow-hidden">
          <div className="flex justify-between items-center mb-2.5">
            <div className="text-[15px] font-bold">即時動態</div>
            <span className="flex items-center gap-1.5 text-xs text-success"><span className="w-[7px] h-[7px] rounded-full bg-success" />連線中</span>
          </div>
          {recent.length === 0 && (
            <div className="text-sm text-base-content/50 py-4 flex items-center gap-2"><Radio size={14} />等待裝置事件…</div>
          )}
          {recent.map((e, i) => {
            const { Icon, c } = evIcon(e.status);
            return (
              <div key={`${e.id}-${i}`} className="flex gap-2.5 items-start py-[7px] text-[13.5px] leading-snug">
                <Icon size={15} className={`mt-[3px] flex-none ${c}`} />
                <span className="flex-1 min-w-0 break-words">{e.eventType}<span className="text-base-content/50"> · {e.udid?.slice(0, 8)}</span></span>
                <span className="num text-xs text-base-content/40 flex-none">{e.timestamp ? relTime(e.timestamp.toDate()) : ""}</span>
              </div>
            );
          })}
          {hasMaint && pendingMaint > 0 && (
            <Link to="/maintenance/list" className="flex gap-2.5 items-center py-[7px] text-[13.5px] text-warning hover:underline">
              <Wrench size={15} />{pendingMaint} 筆維修申請待處理
            </Link>
          )}
          {hasOverdue && (
            <Link to="/rental/list" className="flex gap-2.5 items-center py-[7px] text-[13.5px] text-error hover:underline">
              <Repeat size={15} />有租借已逾期未歸還
            </Link>
          )}
        </div>
      </div>}

      {/* Without the device module the notices above have no card to live in. */}
      {!hasMdm && (hasOverdue || (hasMaint && pendingMaint > 0)) && (
        <section className="fleet-card p-6 flex flex-col gap-0.5 max-w-md">
          <div className="text-[15px] font-bold mb-2.5">待處理</div>
          {hasMaint && pendingMaint > 0 && (
            <Link to="/maintenance/list" className="flex gap-2.5 items-center py-[7px] text-[13.5px] text-warning hover:underline">
              <Wrench size={15} />{pendingMaint} 筆維修申請待處理
            </Link>
          )}
          {hasOverdue && (
            <Link to="/rental/list" className="flex gap-2.5 items-center py-[7px] text-[13.5px] text-error hover:underline">
              <Repeat size={15} />有租借已逾期未歸還
            </Link>
          )}
        </section>
      )}
    </div>
  );
}
