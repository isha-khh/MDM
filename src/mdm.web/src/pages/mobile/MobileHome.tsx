import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Clock } from "lucide-react";
import apiClient from "../../lib/apiClient";
import { useAuthStore } from "../../stores/authStore";
import { MobileShell } from "../../components/mobile/MobileShell";
import { usePendingActions, useOnlineStatus, flush, discardAction } from "../../lib/offlineQueue";
import { type Rental, groupByRentalNumber } from "../../lib/rentalTypes";

const statusBadge: Record<string, string> = {
  active: "badge-warning",
  pending_return: "badge-info",
};
const statusLabel: Record<string, string> = {
  active: "借出中",
  pending_return: "待核對",
};

export function MobileHome() {
  const { user } = useAuthStore();
  const online = useOnlineStatus();
  const pending = usePendingActions();
  const [rentals, setRentals] = useState<Rental[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const { data } = await apiClient.get("/api/rentals");
      setRentals(data.rentals || []);
    } catch { /* offline or a transient error — the pending-sync card above still shows queued work */ }
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);
  // Refresh the list once queued items finish syncing so a card's status
  // (e.g. active -> pending_return after submit-return goes through) updates.
  useEffect(() => { if (online && pending.length === 0) load(); }, [online, pending.length]);

  const myGroups = groupByRentalNumber(rentals)
    .filter((g) => g.borrower_id === user?.id && (g.status === "active" || g.status === "pending_return"));

  // Count queued daily reports per rental for the badge on that button;
  // other queued actions (e.g. a renewal request) get their own marker below.
  const queuedReports = new Map<string, number>();
  const queuedExtend = new Set<string>();
  for (const p of pending) {
    if (p.type === "daily-report") queuedReports.set(p.rentalId, (queuedReports.get(p.rentalId) || 0) + 1);
    if (p.type === "extend") queuedExtend.add(p.rentalId);
  }

  return (
    <MobileShell title="我的租借">
      {pending.length > 0 && (
        <div className="rounded-[18px] bg-[#f6ead2] text-[#5e3f07] dark:bg-warning/20 p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Clock size={16} />
            <span className="text-sm font-bold">{pending.length} 筆資料待同步</span>
          </div>
          <div className="text-xs opacity-80 leading-relaxed">
            已存在裝置上，恢復連線（含公司 VPN）後會自動送出，也可以手動重試。
          </div>
          {pending.some((p) => p.status === "failed") && (
            <ul className="text-xs text-error flex flex-col gap-1">
              {pending.filter((p) => p.status === "failed").map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <span>單號 {p.rentalNumber}：{p.error}</span>
                  <button className="btn btn-ghost btn-xs" onClick={() => discardAction(p.id)}>捨棄</button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="btn btn-outline btn-warning btn-sm" disabled={!online} onClick={() => flush()}>
            立即重試同步
          </button>
        </div>
      )}

      
      {loading ? (
        <div className="flex justify-center py-12"><span className="loading loading-spinner"></span></div>
      ) : myGroups.length === 0 ? (
        <div className="text-center py-12 text-sm text-base-content/50">目前沒有進行中的租借</div>
      ) : (
        myGroups.map((g) => {
          const rentalId = g.rentals[0].id;
          const queuedCount = queuedReports.get(rentalId) || 0;
          const extendQueued = queuedExtend.has(rentalId);
          return (
            <div key={g.rental_number} className="bg-base-100 rounded-[22px]">
              <div className="p-[18px] flex flex-col gap-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm">
                      {g.rentals.map((r) => r.asset_name).join("、")}
                      <span className="font-normal text-base-content/50 text-xs">　{g.rentals.map((r) => r.asset_number).join(", ")}</span>
                    </div>
                    <div className="text-xs text-base-content/40 mt-0.5">單號 {g.rental_number}</div>
                  </div>
                  <span className={`badge ${statusBadge[g.status]} badge-sm whitespace-nowrap`}>{statusLabel[g.status]}</span>
                </div>

                {g.status === "active" ? (
                  <>
                    {(() => {
                      const start = new Date(g.borrow_date).getTime();
                      const end = g.expected_return ? new Date(g.expected_return).getTime() : NaN;
                      const day = 86400000;
                      const total = isNaN(end) ? 0 : Math.max(1, Math.round((end - start) / day) + 1);
                      const used = isNaN(end) ? 0 : Math.min(total, Math.max(0, Math.floor((Date.now() - start) / day) + 1));
                      const left = Math.max(0, total - used);
                      return (
                        <div>
                          <div className="flex justify-between text-[13px] text-base-content/65 mb-2">
                            <span>{g.borrow_date?.slice(5, 10).replace("-", "/")} 借出</span>
                            <span>{total > 0 ? <>還剩 <b className="text-base-content">{left} 天</b> · </> : null}{g.expected_return?.slice(5, 10).replace("-", "/") || "—"} 歸還</span>
                          </div>
                          {total > 0 && total <= 31 && (
                            <div className="flex gap-[3px]">
                              {Array.from({ length: total }).map((_, i) => (
                                <div key={i} className={`flex-1 h-2 rounded-[3px] ${i < used ? "bg-primary" : "bg-base-300"}`} />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    {(g.pending_extension || extendQueued) && (
                      <div className="text-xs text-warning-content bg-warning/10 rounded-lg px-3 py-2">
                        {g.pending_extension
                          ? `續借申請審核中（續借至 ${g.pending_extension.requested_expected_return}）`
                          : "續借申請已存在裝置上，等待同步"}
                      </div>
                    )}
                    <div className="flex gap-2">
                      {g.daily_tracking_required && (
                        <Link to={`/m/rentals/${rentalId}/daily-report`} className="flex-1 h-12 rounded-[14px] bg-neutral text-neutral-content text-[15px] font-medium flex items-center justify-center relative">
                          今日回報
                          {queuedCount > 0 && (
                            <span className="absolute -top-1.5 -right-1.5 badge badge-error badge-xs">{queuedCount}</span>
                          )}
                        </Link>
                      )}
                      <Link to={`/m/rentals/${rentalId}/submit-return`} className="flex-1 h-12 rounded-[14px] border border-base-300 text-[15px] flex items-center justify-center">我要歸還</Link>
                    </div>
                    {!g.pending_extension && !extendQueued && (
                      <Link to={`/m/rentals/${rentalId}/extend`} className="text-center text-sm text-primary py-1">我要續借</Link>
                    )}
                  </>
                ) : (
                  <div className="text-xs text-base-content/60">已送出歸還回報，等待保管人核對</div>
                )}
              </div>
            </div>
          );
        })
      )}
    </MobileShell>
  );
}
