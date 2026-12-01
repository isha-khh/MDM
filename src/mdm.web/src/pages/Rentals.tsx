import { useState, useEffect, useMemo, useRef } from "react";
import { useAuthStore } from "../stores/authStore";
import { useTranslation } from "react-i18next";
import { AssetPicker } from "../components/AssetPicker";
import { CategoryLeafSelect } from "../components/CategoryLeafSelect";
import apiClient from "../lib/apiClient";
import DOMPurify from "dompurify";
import { useDialog } from "../components/DialogProvider";
import { Search, List, Tablet, ArchiveRestore,
  Check, X, RotateCcw, Play, UserPlus, Clock,
  CheckCircle, AlertCircle, ArrowRight, FileDown, Archive, Plus, Trash2, Gauge, CalendarPlus, Columns3,
} from "lucide-react";
import type { ColDef, GridApi, GridReadyEvent, ICellRendererParams } from "ag-grid-enterprise";
import { DataGrid } from "../components/DataGrid";
import { type ChecklistItem, type ChecklistAnswers, isChecklistItemFilled } from "../lib/checklist";
import { ChecklistFields } from "../components/ChecklistFields";
import { type Rental, type RentalGroup, type DailyReport, groupByRentalNumber } from "../lib/rentalTypes";
import { rentalSpanText, rentalSpanTitle, rentalStartDate, taipeiToday } from "../lib/rentalTime";
import { RentalDetailCard } from "../components/RentalDetailCard";
import { ArchivedRentalsDialog } from "../components/ArchivedRentalsDialog";
import { minExtendDate } from "../lib/dates";

interface UserOption {
  id: string;
  username: string;
  display_name: string;
}

const statusConfig: Record<string, { label: string; badge: string; icon: React.ReactNode }> = {
  pending:        { label: "待核准", badge: "badge-warning", icon: <Clock size={14} /> },
  approved:       { label: "已核准", badge: "badge-info",    icon: <Check size={14} /> },
  active:         { label: "借出中", badge: "badge-success", icon: <Play size={14} /> },
  pending_return: { label: "待核對", badge: "badge-info",    icon: <Clock size={14} /> },
  returned:       { label: "已歸還", badge: "badge-ghost",   icon: <RotateCcw size={14} /> },
  rejected:       { label: "已拒絕", badge: "badge-error",   icon: <X size={14} /> },
  cancelled:      { label: "已取消", badge: "badge-ghost",   icon: <X size={14} /> },
};

async function downloadExportExcel(ids?: string[]) {
  const params = new URLSearchParams();
  if (ids && ids.length > 0) {
    params.set("ids", ids.join(","));
  }
  const resp = await apiClient.get(`/api/rentals-export?${params}`, {
    responseType: "blob",
  });
  const url = URL.createObjectURL(resp.data);
  const a = document.createElement("a");
  a.href = url;
  const disposition = resp.headers["content-disposition"] || "";
  const match = disposition.match(/filename="?([^"]+)"?/);
  a.download = match?.[1] || `租借記錄_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Desktop always has network, so a checklist photo just uploads immediately
// and the real id is stored — no local-blob staging needed (that's the
// mobile self-service pages' offline-queue concern, see src/lib/offlineQueue.ts).
async function uploadChecklistPhoto(file: File, item: ChecklistItem, rentalNumber: number): Promise<string> {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("rental_number", String(rentalNumber));
  form.append("item_key", item.key);
  const { data } = await apiClient.post("/api/checklist-photos", form, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return data.id;
}

// 欄位的顯示、順序、寬度記在這個瀏覽器；欄位組合改版時換 key，舊的設定就不會套用。
const COLUMN_STATE_KEY = "mdm.rentals.columns.v2";

function loadColumnState() {
  try {
    const raw = localStorage.getItem(COLUMN_STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const BOARD_COLUMNS = [
  { status: "pending", title: "待核准", dot: "bg-warning", hint: "" },
  { status: "approved", title: "已核准 · 待取件", dot: "bg-info", hint: "" },
  { status: "active", title: "借出中", dot: "bg-primary", hint: "依到期日排序" },
  { status: "pending_return", title: "待核對", dot: "bg-success", hint: "借用人已回報歸還" },
] as const;

function boardFlags(g: RentalGroup): { label: string; cls: string }[] {
  const out: { label: string; cls: string }[] = [];
  const today = taipeiToday();
  const end = (g.rentals[0]?.end_at || g.expected_return || "").slice(0, 10);
  if ((g.status === "active" || g.status === "pending_return") && end) {
    if (end < today) out.push({ label: "逾期", cls: "bg-error/12 text-error" });
    else if (end === today) out.push({ label: "今日到期", cls: "bg-warning/15 text-warning" });
  }
  if (g.pending_extension) out.push({ label: "續借申請", cls: "bg-warning/15 text-warning" });
  if (g.status === "active" && g.daily_tracking_required) out.push({ label: "每日回報", cls: "bg-primary/12 text-primary" });
  if (g.rentals[0]?.created_via === "api") out.push({ label: "派發系統", cls: "bg-base-200 text-base-content/60" });
  return out;
}

export function Rentals() {
  const { t } = useTranslation();
  const { user } = useAuthStore();
  const dialog = useDialog();
  const [rentals, setRentals] = useState<Rental[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [categories, setCategories] = useState<{ id: string; parent_id: string | null; name: string; level: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [createTab, setCreateTab] = useState<"asset" | "category">("asset");
  const [statusFilter, setStatusFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [showArchivedDialog, setShowArchivedDialog] = useState(false);

  // Selection — by rental_number
  const [selectedNumbers, setSelectedNumbers] = useState<Set<number>>(new Set());

  // Create form — shared
  const todayStr = () => new Date().toISOString().slice(0, 10);
  const [borrowerId, setBorrowerId] = useState("");
  const [purpose, setPurpose] = useState("");
  const [borrowDate, setBorrowDate] = useState(todayStr());
  const [expectedReturn, setExpectedReturn] = useState("");
  const [multiDayReason, setMultiDayReason] = useState("");
  const [period, setPeriod] = useState<"full" | "am" | "pm">("full");
  const [notes, setNotes] = useState("");
  const [creating, setCreating] = useState(false);
  // Asset mode
  const [selectedAssets, setSelectedAssets] = useState<string[]>([]);
  // Category mode — multiple lines
  const [catLines, setCatLines] = useState<{ categoryId: string; quantity: number }[]>([{ categoryId: "", quantity: 1 }]);

  const groups = useMemo(() => groupByRentalNumber(rentals), [rentals]);
  const [view, setView] = useState<"board" | "list">(() => (localStorage.getItem("rentals.view") as "board" | "list") || "board");
  const [boardSearch, setBoardSearch] = useState("");
  const setViewMode = (v: "board" | "list") => { setView(v); localStorage.setItem("rentals.view", v); };
  const boardGroups = useMemo(() => {
    const q = boardSearch.trim().toLowerCase();
    return groups
      .filter((g) => BOARD_COLUMNS.some((c) => c.status === g.status))
      .filter((g) => !q || String(g.rental_number).includes(q) || (g.borrower_name || "").toLowerCase().includes(q)
        || g.rentals.some((r) => `${r.asset_number} ${r.device_name} ${r.asset_name}`.toLowerCase().includes(q)))
      .sort((x, y) => (x.expected_return || "9999").localeCompare(y.expected_return || "9999"));
  }, [groups, boardSearch]);
  const activeCount = groups.filter((g) => g.status === "active").length;

  const gridApi = useRef<GridApi | null>(null);
  const onGridReady = (e: GridReadyEvent) => {
    gridApi.current = e.api;
    const saved = loadColumnState();
    if (saved) e.api.applyColumnState({ state: saved, applyOrder: true });
  };
  const saveColumnState = () => {
    if (!gridApi.current) return;
    try {
      localStorage.setItem(COLUMN_STATE_KEY, JSON.stringify(gridApi.current.getColumnState()));
    } catch { /* storage unavailable: the layout just won't be remembered */ }
  };
  const resetColumns = () => {
    gridApi.current?.resetColumnState();
    // resetting fires the column events, which save the default layout; forget it again after they have run
    setTimeout(() => { try { localStorage.removeItem(COLUMN_STATE_KEY); } catch { /* ignore */ } }, 0);
  };

  const loadRentals = async () => {
    setLoading(true);
    try {
      const { data } = await apiClient.get("/api/rentals", {
        params: { status: statusFilter, show_archived: showArchived ? "true" : "" },
      });
      setRentals(data.rentals || []);
      setSelectedNumbers(new Set());
    } catch (err) { console.error("Load rentals:", err); }
    finally { setLoading(false); }
  };

  const loadUsers = async () => {
    try {
      const { data } = await apiClient.get("/api/users-list");
      setUsers(data.users || []);
    } catch { /* */ }
  };

  const loadCategories = async () => {
    try {
      const { data } = await apiClient.get("/api/categories");
      setCategories(data.categories || []);
    } catch { /* */ }
  };

  useEffect(() => { loadRentals(); }, [statusFilter, showArchived]);
  useEffect(() => { loadUsers(); loadCategories(); }, []);

  const resetCreateForm = () => {
    setSelectedAssets([]);
    setBorrowerId("");
    setPurpose("");
    setBorrowDate(todayStr());
    setExpectedReturn("");
    setMultiDayReason("");
    setPeriod("full");
    setNotes("");
    setCatLines([{ categoryId: "", quantity: 1 }]);
  };

  // Multi-day rentals (borrow_date ≠ expected_return) only need a reason when
  // they touch a "逐日追蹤" category (e.g. vehicles) — enforced server-side,
  // and resolved here (含繼承, via /api/category-rental-rules/resolve) so the
  // field only appears when it'll actually be required, instead of on every
  // multi-day booking regardless of category.
  const isMultiDay = !!expectedReturn && expectedReturn !== borrowDate;
  const [dailyTrackingHit, setDailyTrackingHit] = useState(false);

  const submitCreate = async () => {
    setCreating(true);
    try {
      const common = {
        borrower_id: borrowerId,
        purpose,
        borrow_date: borrowDate || null,
        // 半天租借限單日：歸還日 = 借出日
        expected_return: period !== "full" ? borrowDate : expectedReturn || null,
        period,
        multi_day_reason: multiDayReason,
        notes,
      };
      if (createTab === "asset") {
        if (!borrowerId || selectedAssets.length === 0) return;
        await apiClient.post("/api/rentals", { asset_ids: selectedAssets, ...common });
      } else {
        const validLines = catLines.filter((l) => l.categoryId && l.quantity >= 1);
        if (!borrowerId || validLines.length === 0) return;
        await apiClient.post("/api/rentals", {
          category_lines: validLines.map((l) => ({ category_id: l.categoryId, quantity: l.quantity })),
          ...common,
        });
      }
      setShowCreate(false);
      resetCreateForm();
      loadRentals();
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { error?: string; devices?: string[] } } })?.response?.data;
      await dialog.error(resp?.error || (err instanceof Error ? err.message : "建立失敗"), resp?.devices || []);
    } finally { setCreating(false); }
  };

  // 分類注意事項（Phase 3）——送出申請前先解析這批資產涉及的分類是否有尚未
  // 同意過的注意事項，有的話攔截提交、跳出彙整 dialog，全部勾選同意後才真的
  // 呼叫 submitCreate() 並記錄同意紀錄。
  const [noticePending, setNoticePending] = useState<{ category_id: string; content: string }[]>([]);
  const [noticeAgreed, setNoticeAgreed] = useState<Record<string, boolean>>({});
  const [noticeChecking, setNoticeChecking] = useState(false);
  const [noticeSubmitting, setNoticeSubmitting] = useState(false);

  const resolveCreateCategoryIds = async (): Promise<string[]> => {
    if (createTab === "category") {
      return Array.from(new Set(catLines.map((l) => l.categoryId).filter((v): v is string => !!v)));
    }
    try {
      const { data } = await apiClient.get("/api/rental-pickable-assets");
      const byId = new Map<string, string | null>(
        (data.assets || []).map((a: { asset_id: string; category_id: string | null }) => [a.asset_id, a.category_id]),
      );
      return Array.from(new Set(selectedAssets.map((id) => byId.get(id)).filter((v): v is string => !!v)));
    } catch { return []; }
  };

  // 所選資產的分類是否全部開放半天出借（決定是否顯示時段選項）
  const [halfDayHit, setHalfDayHit] = useState(false);
  // 所選資產的分類是否全部開放預約（顯示預約提示）
  const [reservationHit, setReservationHit] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const categoryIds = await resolveCreateCategoryIds();
      if (categoryIds.length === 0) {
        if (!cancelled) { setDailyTrackingHit(false); setHalfDayHit(false); setReservationHit(false); setPeriod("full"); }
        return;
      }
      try {
        const { data } = await apiClient.get("/api/category-rental-rules/resolve", {
          params: { category_ids: categoryIds.join(",") },
        });
        if (cancelled) return;
        setDailyTrackingHit(isMultiDay && !!data.daily_tracking_required);
        setHalfDayHit(!!data.half_day_enabled);
        setReservationHit(!!data.reservation_enabled);
        if (!data.half_day_enabled) setPeriod("full");
      } catch {
        if (!cancelled) { setDailyTrackingHit(false); setHalfDayHit(false); setReservationHit(false); setPeriod("full"); }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMultiDay, createTab, selectedAssets, catLines]);

  const handleCreateClick = async () => {
    setNoticeChecking(true);
    try {
      const categoryIds = await resolveCreateCategoryIds();
      if (categoryIds.length === 0) { await submitCreate(); return; }
      const { data } = await apiClient.get("/api/category-notices/resolve", {
        params: { category_ids: categoryIds.join(",") },
      });
      const pending: { category_id: string; content: string }[] = data.pending || [];
      if (pending.length === 0) {
        await submitCreate();
      } else {
        setNoticePending(pending);
        setNoticeAgreed({});
      }
    } catch {
      await submitCreate();
    } finally { setNoticeChecking(false); }
  };

  const allNoticesAgreed = noticePending.every((n) => noticeAgreed[n.category_id]);

  const confirmNoticesAndCreate = async () => {
    setNoticeSubmitting(true);
    try {
      await apiClient.post("/api/category-notice-acks", { category_ids: noticePending.map((n) => n.category_id) });
      setNoticePending([]);
      await submitCreate();
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { error?: string } } })?.response?.data;
      await dialog.error(resp?.error || "同意紀錄寫入失敗");
    } finally { setNoticeSubmitting(false); }
  };

  // Return dialog state — checklist items are resolved dynamically per the
  // batch's asset categories (Phase 2a). Phase 2b splits the actual submit
  // into two stages sharing this one dialog shell: "submit" is the borrower
  // (or admin) reporting while the devices are still with them, "verify" is
  // the custodian (or admin) confirming/correcting that report before the
  // devices are marked returned.
  const [returnGroup, setReturnGroup] = useState<RentalGroup | null>(null);
  const [returnStage, setReturnStage] = useState<"submit" | "verify">("submit");
  const [returnItems, setReturnItems] = useState<ChecklistItem[]>([]);
  const [returnItemsLoading, setReturnItemsLoading] = useState(false);
  const [returnValues, setReturnValues] = useState<ChecklistAnswers>({});
  const [returnNotes, setReturnNotes] = useState("");
  const [crossDayReason, setCrossDayReason] = useState("");

  const allRequiredFilled = returnItems.every((item) => isChecklistItemFilled(item, returnValues[item.key]));
  // Only relevant at the verify stage: a daily-tracking rental that's being
  // verified after its expected_return date needs an overrun explanation —
  // mirrors the backend's own check, just surfaced before submit instead of
  // rejected after.
  const isOverdueVerify = returnStage === "verify" && !!returnGroup?.daily_tracking_required
    && !!returnGroup?.expected_return && todayStr() > returnGroup.expected_return;

  // Read-only history shown alongside the verify-stage dialog for
  // daily-tracking rentals, so the custodian can sanity-check the reported
  // checklist against each day's individual entry before confirming.
  const [verifyDailyReports, setVerifyDailyReports] = useState<DailyReport[]>([]);

  const openReturnDialog = async (group: RentalGroup, stage: "submit" | "verify") => {
    setReturnGroup(group);
    setReturnStage(stage);
    setReturnValues(stage === "verify" ? (group.return_checklist_reported || {}) : {});
    setReturnNotes("");
    setCrossDayReason("");
    setVerifyDailyReports([]);
    setReturnItemsLoading(true);
    try {
      const categoryIds = Array.from(new Set(group.rentals.map((rl) => rl.category_id).filter((v): v is string => !!v)));
      const { data } = await apiClient.get("/api/checklist-templates/resolve", {
        params: { category_ids: categoryIds.join(",") },
      });
      setReturnItems(data.items || []);
    } catch {
      setReturnItems([]);
    } finally { setReturnItemsLoading(false); }

    if (stage === "verify" && group.daily_tracking_required) {
      try {
        const { data } = await apiClient.get(`/api/rentals/${group.rentals[0].id}/daily-reports`);
        setVerifyDailyReports(data.reports || []);
      } catch { /* best-effort, not required to complete verification */ }
    }
  };

  // Daily report dialog (逐日追蹤分類：每日回報，跟歸還是分開的動作)。項目
  // 跟歸還清點共用同一套分類範本解析（Phase 2a 之前這裡曾經寫死一個「里程數」
  // 欄位，現在改成跟歸還一樣依分類動態渲染）。
  const [dailyReportGroup, setDailyReportGroup] = useState<RentalGroup | null>(null);
  const [dailyReportDate, setDailyReportDate] = useState("");
  const [dailyReportItems, setDailyReportItems] = useState<ChecklistItem[]>([]);
  const [dailyReportItemsLoading, setDailyReportItemsLoading] = useState(false);
  const [dailyReportValues, setDailyReportValues] = useState<ChecklistAnswers>({});
  const [dailyReportBackfillReason, setDailyReportBackfillReason] = useState("");
  const [dailyReportExistingDates, setDailyReportExistingDates] = useState<string[]>([]);
  const [dailyReportSubmitting, setDailyReportSubmitting] = useState(false);

  const isDailyReportBackfill = dailyReportDate !== "" && dailyReportDate !== todayStr();
  const dailyReportRequiredFilled = dailyReportItems.every((item) => isChecklistItemFilled(item, dailyReportValues[item.key]));

  const openDailyReport = async (group: RentalGroup) => {
    const rentalId = group.rentals[0].id;
    let existingDates: string[] = [];
    try {
      const { data } = await apiClient.get(`/api/rentals/${rentalId}/daily-reports`);
      existingDates = (data.reports as DailyReport[] || []).map((r) => r.report_date);
    } catch { /* best-effort — an empty list just means no prior reports fetched */ }
    setDailyReportExistingDates(existingDates);
    setDailyReportGroup(group);
    setDailyReportValues({});
    setDailyReportBackfillReason("");
    // Default to today unless it's already covered, in which case default to
    // blank so the user has to deliberately pick a missed day to backfill.
    setDailyReportDate(existingDates.includes(todayStr()) ? "" : todayStr());

    setDailyReportItemsLoading(true);
    try {
      const categoryIds = Array.from(new Set(group.rentals.map((rl) => rl.category_id).filter((v): v is string => !!v)));
      const { data } = await apiClient.get("/api/checklist-templates/resolve", {
        params: { category_ids: categoryIds.join(",") },
      });
      setDailyReportItems(data.items || []);
    } catch {
      setDailyReportItems([]);
    } finally { setDailyReportItemsLoading(false); }
  };

  // Closes the dialog AND clears dailyReportItems together — leaving stale
  // (non-empty) items around while dailyReportGroup is null would make the
  // dialog's still-mounted (just CSS-hidden) content try to render
  // ChecklistFields with rentalNumber={dailyReportGroup!.rental_number},
  // crashing on the null dereference.
  const closeDailyReportDialog = () => {
    setDailyReportGroup(null);
    setDailyReportItems([]);
  };

  const confirmDailyReport = async () => {
    if (!dailyReportGroup || !dailyReportDate) return;
    setDailyReportSubmitting(true);
    try {
      const body: Record<string, unknown> = { checklist: dailyReportValues };
      if (isDailyReportBackfill) {
        body.report_date = dailyReportDate;
        body.backfill_reason = dailyReportBackfillReason;
      }
      await apiClient.post(`/api/rentals/${dailyReportGroup.rentals[0].id}/daily-report`, body);
      closeDailyReportDialog();
      loadRentals();
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { error?: string } } })?.response?.data;
      await dialog.error(resp?.error || (err instanceof Error ? err.message : "回報失敗"));
    } finally { setDailyReportSubmitting(false); }
  };

  // 續借（延長預計歸還日）：借用人/管理員申請 → 保管人/管理員審核，核准後
  // 預計歸還日才會真的更新。
  const [extendGroup, setExtendGroup] = useState<RentalGroup | null>(null);
  const [extendDate, setExtendDate] = useState("");
  const [extendReason, setExtendReason] = useState("");
  const [extendSubmitting, setExtendSubmitting] = useState(false);
  const [reviewGroup, setReviewGroup] = useState<RentalGroup | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  // The new date must be later than the current one and not in the past
  // (an already-overdue rental can't be "renewed" to a date that's also past).
  const extendMinDate = minExtendDate(extendGroup?.expected_return, todayStr());

  const openExtendDialog = (group: RentalGroup) => {
    setExtendGroup(group);
    setExtendDate(minExtendDate(group.expected_return, todayStr()));
    setExtendReason("");
  };

  const confirmExtend = async () => {
    if (!extendGroup) return;
    setExtendSubmitting(true);
    try {
      await apiClient.post(`/api/rentals/${extendGroup.rentals[0].id}/extend`, {
        new_expected_return: extendDate,
        reason: extendReason,
      });
      setExtendGroup(null);
      loadRentals();
      await dialog.success("續借申請已送出，待保管人／管理員審核後才會更新預計歸還日");
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { error?: string } } })?.response?.data;
      await dialog.error(resp?.error || (err instanceof Error ? err.message : "續借申請失敗"));
    } finally { setExtendSubmitting(false); }
  };

  const openReviewDialog = (group: RentalGroup) => {
    setReviewGroup(group);
    setReviewNote("");
  };

  const decideExtension = async (action: "approve" | "reject") => {
    const ext = reviewGroup?.pending_extension;
    if (!ext) return;
    setReviewSubmitting(true);
    try {
      await apiClient.post(`/api/rental-extensions/${ext.id}/${action}`, { note: reviewNote });
      setReviewGroup(null);
      loadRentals();
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { error?: string } } })?.response?.data;
      await dialog.error(resp?.error || (err instanceof Error ? err.message : "審核失敗"));
      loadRentals();
    } finally { setReviewSubmitting(false); }
  };

  // Handing over before the booked day marks the car as out (and tells the
  // dispatch system so) while it is still in the lot, so ask first.
  const activateConfirmText = (g: RentalGroup) => {
    const start = rentalStartDate(g);
    if (start <= taipeiToday()) return undefined;
    return `這筆租借排定在 ${rentalSpanText(g)}，還沒到借出日。現在就借出嗎？\n（借出後狀態會變成「借出中」，請確認是現在要交車。）`;
  };

  const doAction = async (rentalId: string, action: string, confirmText?: string) => {
    const labels: Record<string, string> = {
      approve: "核准此租借申請（整批）？",
      activate: "確認借出裝置（整批）？",
      reject: "拒絕此租借申請（整批）？",
    };
    if (!(await dialog.confirm(confirmText || labels[action] || `${action}?`))) return;
    try {
      await apiClient.post(`/api/rentals/${rentalId}/${action}`);
      loadRentals();
    } catch (err) {
      // The server says why (e.g. the previous borrower has not returned the car yet).
      const serverMsg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      await dialog.error("操作失敗: " + (serverMsg || (err instanceof Error ? err.message : "")));
    }
  };

  // Same reasoning as closeDailyReportDialog — clear returnItems together
  // with returnGroup so the still-mounted (CSS-hidden) dialog never renders
  // ChecklistFields with rentalNumber={returnGroup!.rental_number} while
  // returnGroup is null.
  const closeReturnDialog = () => {
    setReturnGroup(null);
    setReturnItems([]);
  };

  const confirmReturn = async () => {
    if (!returnGroup) return;
    try {
      if (returnStage === "submit") {
        await apiClient.post(`/api/rentals/${returnGroup.rentals[0].id}/submit-return`, {
          notes: returnNotes,
          checklist: returnValues,
        });
      } else {
        await apiClient.post(`/api/rentals/${returnGroup.rentals[0].id}/return`, {
          notes: returnNotes,
          checklist: returnValues,
          cross_day_reason: crossDayReason,
        });
      }
      closeReturnDialog();
      loadRentals();
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { error?: string } } })?.response?.data;
      await dialog.error(resp?.error || "歸還失敗: " + (err instanceof Error ? err.message : ""));
    }
  };

  const isAdmin = user?.role === "admin";
  const isViewer = user?.role === "viewer";
  const canExport = user?.role === "admin" || user?.role === "operator";

  useEffect(() => {
    if (isViewer && user?.id && !borrowerId) {
      setBorrowerId(user.id);
    }
  }, [isViewer, user]);

  const canApprove = (group: RentalGroup) => {
    if (isAdmin) return true;
    if (group.custodian_id && group.custodian_id === user?.id) return true;
    return false;
  };

  // Selection helpers
  const toggleSelect = (num: number) => {
    setSelectedNumbers((prev) => {
      const next = new Set(prev);
      if (next.has(num)) next.delete(num); else next.add(num);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedNumbers.size === groups.length) {
      setSelectedNumbers(new Set());
    } else {
      setSelectedNumbers(new Set(groups.map((g) => g.rental_number)));
    }
  };

  const selectedGroups = useMemo(
    () => groups.filter((g) => selectedNumbers.has(g.rental_number)),
    [groups, selectedNumbers],
  );

  // Export
  const handleExport = async () => {
    const target = selectedGroups.length > 0 ? selectedGroups : groups;
    if (target.length === 0) return;
    const ids = target.flatMap((g) => g.rentals.map((r) => r.id));
    await downloadExportExcel(ids);
  };

  const columnDefs = useMemo<ColDef<RentalGroup>[]>(() => {
    const defs: ColDef<RentalGroup>[] = [];
    // 勾選與展開合在同一欄（箭頭在前、勾選框在後），單號改叫 ID，前面三欄省下一點寬度給資產與用途。
    defs.push({
      headerName: "",
      colId: "expand",
      width: canExport ? 76 : 44,
      pinned: "left",
      sortable: false,
      filter: false,
      resizable: false,
      suppressHeaderMenuButton: true,
      suppressHeaderFilterButton: true,
      headerComponent: canExport
        ? () => (
            <input
              type="checkbox"
              className="checkbox checkbox-xs ml-8"
              aria-label="全選"
              checked={groups.length > 0 && selectedNumbers.size === groups.length}
              onChange={toggleSelectAll}
            />
          )
        : undefined,
      cellRenderer: "agGroupCellRenderer",
      cellRendererParams: {
        suppressCount: true,
        innerRenderer: canExport
          ? (p: ICellRendererParams<RentalGroup>) => (
              <input
                type="checkbox"
                className="checkbox checkbox-xs"
                aria-label={`勾選 ${p.data?.rental_number}`}
                checked={!!p.data && selectedNumbers.has(p.data.rental_number)}
                onChange={() => p.data && toggleSelect(p.data.rental_number)}
              />
            )
          : undefined,
      },
    });
    defs.push({
      headerName: "ID",
      field: "rental_number",
      width: 56,
      suppressHeaderMenuButton: true,
      suppressHeaderFilterButton: true,
      cellRenderer: (p: ICellRendererParams<RentalGroup>) => (
        <span className="font-mono text-sm font-medium">
          {p.value}
          {p.data!.is_archived && <span className="badge badge-xs badge-ghost ml-1">存查</span>}
        </span>
      ),
    });
    defs.push({
      headerName: "資產",
      colId: "device",
      minWidth: 112,
      flex: 2.2,
      tooltipValueGetter: (p) => (p.data ? p.data.rentals.map((r) => r.device_name || r.asset_name || r.device_serial || r.asset_number || "-").join("、") : ""),
      valueGetter: (p) => {
        const r = p.data?.rentals[0];
        return r?.device_name || r?.asset_name || r?.device_serial || r?.asset_number || "";
      },
      cellRenderer: (p: ICellRendererParams<RentalGroup>) => {
        const first = p.data!.rentals[0];
        const primary = first.device_name || first.asset_name || first.device_serial || first.asset_number || "-";
        const secondary = first.device_serial || first.asset_number;
        return p.data!.rentals.length > 1 ? (
          <div>
            <span className="font-medium">{primary}</span>
            <span className="badge badge-sm badge-outline ml-1">共 {p.data!.rentals.length} 件</span>
          </div>
        ) : (
          <div>
            <div className="font-medium">{primary}{!first.device_udid && <span className="badge badge-xs badge-outline ml-1">獨立</span>}</div>
            <div className="text-xs opacity-50 font-mono">{secondary}</div>
          </div>
        );
      },
    });
    defs.push({ headerName: "借用人", field: "borrower_name", minWidth: 76, flex: 0.9, cellClass: "font-medium", suppressHeaderMenuButton: true, suppressHeaderFilterButton: true });
    // 保管人與核准人預設不顯示（展開列的資訊卡看得到；要看可從右側「欄位」面板打開）
    defs.push({ headerName: "保管人", field: "custodian_name", width: 100, hide: true, cellClass: "text-sm opacity-70", valueFormatter: (p) => p.value || "-" });
    defs.push({
      headerName: "用途",
      field: "purpose",
      minWidth: 100,
      flex: 2,
      tooltipValueGetter: (p) => p.data?.purpose || "",
      cellClass: "text-sm",
      cellRenderer: (p: ICellRendererParams<RentalGroup>) => (
        <span className="inline-flex items-center gap-1 max-w-full">
          {p.data?.created_via === "api" && (
            <span className="badge badge-xs badge-primary badge-outline whitespace-nowrap shrink-0" title={p.data.external_ref || "派發系統建立"}>派發系統</span>
          )}
          <span className="truncate">{p.value || "-"}</span>
        </span>
      ),
    });
    defs.push({
      headerName: "狀態",
      field: "status",
      minWidth: 92,
      flex: 0.9,
      suppressHeaderMenuButton: true,
      suppressHeaderFilterButton: true,
      cellRenderer: (p: ICellRendererParams<RentalGroup>) => {
        const sc = statusConfig[p.value as string] || statusConfig.pending;
        return <span className={`badge badge-sm gap-1 ${sc.badge}`}>{sc.icon} {sc.label}</span>;
      },
    });
    // 借出日期與預計歸還合併成一欄：派發系統的預約顯示「11/26 09:16–17:16」，
    // 其他租借顯示「10/30 – 11/02」「10/30 上午」；滑過去看完整日期。
    defs.push({
      headerName: "時段",
      colId: "span",
      field: "borrow_date",
      minWidth: 164,
      flex: 1.5,
      suppressHeaderMenuButton: true,
      suppressHeaderFilterButton: true,
      tooltipValueGetter: (p) => (p.data ? rentalSpanTitle(p.data) : ""),
      cellRenderer: (p: ICellRendererParams<RentalGroup>) => {
        const g = p.data;
        if (!g) return null;
        return (
          <span className="inline-flex items-center gap-1 max-w-full">
            <span className="truncate text-sm">{rentalSpanText(g)}</span>
            {g.pending_extension && (
              <span
                className="badge badge-warning badge-xs whitespace-nowrap shrink-0"
                title={`申請續借至 ${g.pending_extension.requested_expected_return}`}
              >
                續借
              </span>
            )}
          </span>
        );
      },
    });
    defs.push({ headerName: "核准人", field: "approver_name", width: 100, hide: true, cellClass: "text-sm", valueFormatter: (p) => p.value || "-" });
    defs.push({
      headerName: "操作",
      colId: "actions",
      width: 224,
      pinned: "right",
      sortable: false,
      filter: false,
      cellRenderer: (p: ICellRendererParams<RentalGroup>) => {
        const g = p.data!;
        const firstRentalId = g.rentals[0].id;
        return (
          <div className="flex gap-1 h-full items-center">
            {g.status === "pending" && canApprove(g) && (
              <>
                <button onClick={() => doAction(firstRentalId, "approve")} className="btn btn-success btn-xs gap-1"><CheckCircle size={12} /> 核准</button>
                <button onClick={() => doAction(firstRentalId, "reject")} className="btn btn-error btn-xs gap-1"><AlertCircle size={12} /> 拒絕</button>
              </>
            )}
            {g.status === "approved" && isAdmin && (
              <button onClick={() => doAction(firstRentalId, "activate", activateConfirmText(g))} className="btn btn-primary btn-xs gap-1"><Play size={12} /> 借出</button>
            )}
            {g.status === "active" && (isAdmin || g.borrower_id === user?.id) && (
              <button onClick={() => openReturnDialog(g, "submit")} className="btn btn-warning btn-xs gap-1"><RotateCcw size={12} /> 我要歸還</button>
            )}
            {g.status === "pending_return" && canApprove(g) && (
              <button onClick={() => openReturnDialog(g, "verify")} className="btn btn-info btn-xs gap-1"><CheckCircle size={12} /> 核對歸還</button>
            )}
            {g.status === "active" && g.daily_tracking_required && (isAdmin || g.borrower_id === user?.id) && (
              <button onClick={() => openDailyReport(g)} className="btn btn-outline btn-xs btn-square" title="每日回報" aria-label="每日回報"><Gauge size={14} /></button>
            )}
            {g.status === "active" && !g.pending_extension && (isAdmin || g.borrower_id === user?.id) && (
              <button onClick={() => openExtendDialog(g)} className="btn btn-outline btn-xs btn-square" title="續借" aria-label="續借"><CalendarPlus size={14} /></button>
            )}
            {g.status === "active" && g.pending_extension && canApprove(g) && (
              <button onClick={() => openReviewDialog(g)} className="btn btn-warning btn-xs gap-1"><CheckCircle size={12} /> 審核續借</button>
            )}
          </div>
        );
      },
    });
    return defs;
  }, [canExport, selectedNumbers, groups.length, isAdmin, user]);

  // Export + archive
  const handleExportAndArchive = async () => {
    if (selectedGroups.length === 0) {
      await dialog.alert("請先勾選要存查的記錄");
      return;
    }
    const allIds = selectedGroups.flatMap((g) => g.rentals.map((r) => r.id));
    await downloadExportExcel(allIds);

    try {
      await apiClient.post("/api/rentals-archive", { ids: allIds });
      loadRentals();
    } catch (err) {
      await dialog.error("標記存查失敗: " + (err instanceof Error ? err.message : ""));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[26px] font-bold">租借管理</h1>
          <span className="text-sm text-base-content/55">進行中 {activeCount} 筆</span>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          {view === "board" && (
            <label className="input input-bordered h-9 flex items-center gap-2 w-56 bg-base-100">
              <Search size={14} className="opacity-50" />
              <input type="text" className="grow min-w-0" placeholder="單號、借用人、資產…" value={boardSearch} onChange={(e) => setBoardSearch(e.target.value)} />
            </label>
          )}
          <div className="h-9 p-[3px] border border-base-300 rounded-[10px] flex gap-0.5 bg-base-100 text-[13px]">
            <button onClick={() => setViewMode("board")} className={`px-2.5 rounded-[7px] flex items-center gap-1.5 ${view === "board" ? "bg-neutral text-neutral-content" : "text-base-content/60"}`}><Columns3 size={14} />看板</button>
            <button onClick={() => setViewMode("list")} className={`px-2.5 rounded-[7px] flex items-center gap-1.5 ${view === "list" ? "bg-neutral text-neutral-content" : "text-base-content/60"}`}><List size={14} />列表</button>
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="select select-bordered select-sm" data-tour="rental-filter">
            <option value="">全部狀態</option>
            <option value="pending">待核准</option>
            <option value="approved">已核准</option>
            <option value="active">借出中</option>
            <option value="pending_return">待核對</option>
            <option value="returned">已歸還</option>
            <option value="rejected">已拒絕</option>
            <option value="cancelled">已取消</option>
          </select>
          <label className="flex items-center gap-1.5 cursor-pointer text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            顯示存查
          </label>
          <button onClick={resetColumns} className="btn btn-ghost btn-sm gap-1" title="還原預設的欄位顯示、順序與寬度">
            <Columns3 size={14} /> 重設欄位
          </button>
          <button onClick={() => setShowCreate(true)} className="btn btn-primary btn-sm gap-1" data-tour="rental-create">
            <UserPlus size={14} /> 新增租借
          </button>
        </div>
      </div>

      {/* Create form */}
      {showCreate && (
        <div className="card bg-base-100 shadow">
          <div className="card-body">
            <div className="flex items-center justify-between mb-2">
              <h2 className="card-title text-base">新增租借申請</h2>
              <button onClick={() => { setShowCreate(false); resetCreateForm(); }} className="btn btn-ghost btn-sm btn-circle"><X size={16} /></button>
            </div>

            {/* Tabs */}
            <div role="tablist" className="tabs tabs-bordered mb-4">
              <button
                role="tab"
                className={`tab${createTab === "asset" ? " tab-active" : ""}`}
                onClick={() => setCreateTab("asset")}
              >
                勾選資產租借
              </button>
              <button
                role="tab"
                className={`tab${createTab === "category" ? " tab-active" : ""}`}
                onClick={() => setCreateTab("category")}
              >
                分類數量租借
              </button>
            </div>

            <div className="space-y-4">
              {/* Asset mode */}
              {createTab === "asset" && (
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">選擇資產</span></label>
                  <AssetPicker selected={selectedAssets} onChange={setSelectedAssets} showFilters />
                </div>
              )}

              {/* Category mode */}
              {createTab === "category" && (
                <div className="space-y-2">
                  <div className="grid grid-cols-[1fr_100px_32px] gap-2 text-xs text-base-content/60 px-1">
                    <span>分類</span><span>數量</span><span />
                  </div>
                  {catLines.map((line, i) => (
                    <div key={i} className="grid grid-cols-[1fr_100px_32px] gap-2 items-center">
                      <CategoryLeafSelect
                        categories={categories}
                        value={line.categoryId}
                        onChange={(id) => setCatLines((prev) => prev.map((l, idx) => idx === i ? { ...l, categoryId: id } : l))}
                      />
                      <input
                        type="number"
                        min={1}
                        value={line.quantity}
                        onChange={(e) => setCatLines((prev) => prev.map((l, idx) => idx === i ? { ...l, quantity: Math.max(1, Number(e.target.value)) } : l))}
                        className="input input-bordered input-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setCatLines((prev) => prev.length === 1 ? prev : prev.filter((_, idx) => idx !== i))}
                        className="btn btn-ghost btn-xs btn-circle text-error"
                        disabled={catLines.length === 1}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCatLines((prev) => [...prev, { categoryId: "", quantity: 1 }])}
                    className="btn btn-ghost btn-xs gap-1 mt-1"
                  >
                    <Plus size={14} /> 新增一行
                  </button>
                </div>
              )}

              {/* Common fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">借用人</span></label>
                  {isViewer ? (
                    <input type="text" value={user?.display_name || user?.username || ""} className="input input-bordered input-sm" disabled />
                  ) : (
                    <select value={borrowerId} onChange={(e) => setBorrowerId(e.target.value)} className="select select-bordered select-sm">
                      <option value="">選擇使用者</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>{u.display_name || u.username}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">借出日期</span></label>
                  <input type="date" value={borrowDate} onChange={(e) => setBorrowDate(e.target.value)} className="input input-bordered input-sm" />
                </div>
                {reservationHit && (
                  <div className="sm:col-span-2 text-xs text-info">
                    此分類可預約：資產目前借出中也能預約之後的日期，只要不與清單上「已排定」的時段重疊；前一位歸還前無法交付。
                  </div>
                )}
                {halfDayHit && (
                  <div className="form-control">
                    <label className="label">
                      <span className="label-text font-medium">借用時段</span>
                      <span className="label-text-alt opacity-60">此分類可半天出借</span>
                    </label>
                    <select value={period} onChange={(e) => setPeriod(e.target.value as "full" | "am" | "pm")} className="select select-bordered select-sm">
                      <option value="full">全天（可跨日）</option>
                      <option value="am">上午</option>
                      <option value="pm">下午</option>
                    </select>
                  </div>
                )}
                {period === "full" && (
                  <div className="form-control">
                    <label className="label"><span className="label-text font-medium">預計歸還日期</span></label>
                    <input type="date" value={expectedReturn} onChange={(e) => setExpectedReturn(e.target.value)} className="input input-bordered input-sm" />
                  </div>
                )}
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">用途</span></label>
                  <input type="text" value={purpose} onChange={(e) => setPurpose(e.target.value)} className="input input-bordered input-sm" placeholder="借用用途" />
                </div>
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">備註</span></label>
                  <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className="input input-bordered input-sm" placeholder="其他備註" />
                </div>
                {isMultiDay && dailyTrackingHit && (
                  <div className="form-control sm:col-span-2">
                    <label className="label">
                      <span className="label-text font-medium">跨日說明</span>
                      <span className="label-text-alt opacity-60">此分類為逐日追蹤，跨日租借需說明原因</span>
                    </label>
                    <input
                      type="text"
                      value={multiDayReason}
                      onChange={(e) => setMultiDayReason(e.target.value)}
                      className="input input-bordered input-sm"
                      placeholder="例如：出差 3 天"
                    />
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleCreateClick}
                  disabled={creating || noticeChecking || !borrowerId || (createTab === "asset" ? selectedAssets.length === 0 : catLines.filter((l) => l.categoryId && l.quantity >= 1).length === 0)}
                  className="btn btn-success btn-sm gap-1"
                >
                  {(creating || noticeChecking) && <span className="loading loading-spinner loading-xs"></span>}
                  提交申請
                </button>
                <button onClick={() => { setShowCreate(false); resetCreateForm(); }} className="btn btn-ghost btn-sm">{t("common.cancel")}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {view === "board" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start" data-tour="rental-table">
          {loading && groups.length === 0 && <div className="col-span-full py-16 flex justify-center"><span className="loading loading-spinner loading-lg" /></div>}
          {BOARD_COLUMNS.map((col) => {
            const cards = boardGroups.filter((g) => g.status === col.status);
            return (
              <div key={col.status} className="flex flex-col gap-2.5 min-w-0">
                <div className="flex items-center gap-2 px-1 pb-1">
                  <span className={`w-[9px] h-[9px] rounded-[3px] ${col.dot}`} />
                  <span className="text-sm font-bold">{col.title}</span>
                  <span className="num text-[13px] text-base-content/45">{cards.length}</span>
                  <span className="flex-1" />
                  <span className="text-xs text-base-content/45">{col.hint}</span>
                </div>
                {cards.length === 0 && (
                  <div className="rounded-[14px] border border-dashed border-base-300 py-8 text-center text-xs text-base-content/40">沒有項目</div>
                )}
                {cards.map((g) => {
                  const flags = boardFlags(g);
                  const firstRentalId = g.rentals[0].id;
                  const assetsText = g.rentals.length > 1
                    ? `${g.rentals[0].asset_number || g.rentals[0].device_name} 等 ${g.rentals.length} 台`
                    : (g.rentals[0].asset_number || g.rentals[0].device_name || g.rentals[0].asset_name || "—");
                  const mine = isAdmin || g.borrower_id === user?.id;
                  return (
                    <div key={g.rental_number} className={`bg-base-100 rounded-[14px] px-4 py-3.5 flex flex-col gap-2.5 border ${flags.some((f) => f.label === "逾期") ? "border-error/40" : "border-transparent"}`}>
                      <div className="flex justify-between items-center gap-2">
                        <span className="num text-[13px] font-medium text-base-content/45">#{g.rental_number}</span>
                        <span className="flex gap-1 flex-wrap justify-end">
                          {flags.map((f) => <span key={f.label} className={`text-[11.5px] px-2 py-0.5 rounded-full ${f.cls}`}>{f.label}</span>)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <div className="w-[30px] h-[30px] rounded-full bg-base-200 flex items-center justify-center text-xs font-bold flex-none">{(g.borrower_name || "?")[0]}</div>
                        <div className="leading-snug min-w-0">
                          <div className="text-sm font-medium truncate">{g.borrower_name}</div>
                          <div className="text-[12.5px] text-base-content/55 truncate">{g.purpose || "—"}</div>
                        </div>
                      </div>
                      <div className="flex flex-col gap-1 text-[12.5px] text-base-content/70">
                        <span className="flex items-center gap-1.5"><Tablet size={13} className="opacity-50 flex-none" /><span className="truncate">{assetsText}</span></span>
                        <span className="flex items-center gap-1.5"><CalendarPlus size={13} className="opacity-50 flex-none" />{rentalSpanText(g)}</span>
                      </div>
                      {(() => {
                        const btn = "flex-1 h-8 rounded-lg text-[13px] flex items-center justify-center";
                        const primary = `${btn} bg-neutral text-neutral-content`;
                        const ghost = `${btn} border border-base-300 hover:bg-base-200`;
                        let actions: React.ReactNode = null;
                        if (g.status === "pending" && canApprove(g)) {
                          actions = (<>
                            <button className={primary} onClick={() => doAction(firstRentalId, "approve")}>核准</button>
                            <button className={ghost} onClick={() => doAction(firstRentalId, "reject")}>拒絕</button>
                          </>);
                        } else if (g.status === "approved" && isAdmin) {
                          actions = <button className={primary} onClick={() => doAction(firstRentalId, "activate", activateConfirmText(g))}>登記借出</button>;
                        } else if (g.status === "active") {
                          if (g.pending_extension && canApprove(g)) {
                            actions = (<>
                              <button className={primary} onClick={() => openReviewDialog(g)}>審核續借</button>
                              {mine && <button className={ghost} onClick={() => openReturnDialog(g, "submit")}>我要歸還</button>}
                            </>);
                          } else if (mine) {
                            actions = (<>
                              <button className={primary} onClick={() => openReturnDialog(g, "submit")}>我要歸還</button>
                              {g.daily_tracking_required
                                ? <button className={ghost} onClick={() => openDailyReport(g)}>每日回報</button>
                                : !g.pending_extension && <button className={ghost} onClick={() => openExtendDialog(g)}>續借</button>}
                            </>);
                          }
                        } else if (g.status === "pending_return" && canApprove(g)) {
                          actions = <button className={primary} onClick={() => openReturnDialog(g, "verify")}>核對歸還</button>;
                        }
                        return actions ? <div className="flex gap-1.5 border-t border-base-200 pt-2.5">{actions}</div> : null;
                      })()}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
      <>
      {/* Workflow */}
      <div className="flex items-center gap-2 text-xs text-base-content/50 px-1" data-tour="rental-workflow">
        <span className="badge badge-warning badge-xs">待核准</span>
        <span className="text-base-content/30">保管人或管理員核准</span>
        <ArrowRight size={12} />
        <span className="badge badge-info badge-xs">已核准</span>
        <ArrowRight size={12} />
        <span className="badge badge-success badge-xs">借出中</span>
        <ArrowRight size={12} />
        <span className="badge badge-info badge-xs">待核對</span>
        <span className="text-base-content/30">借用人回報，保管人核對</span>
        <ArrowRight size={12} />
        <span className="badge badge-ghost badge-xs">已歸還</span>
      </div>

      {/* Export buttons */}
      {canExport && (
        <div className="flex gap-2 items-center">
          <button onClick={handleExport} disabled={groups.length === 0} className="btn btn-outline btn-sm gap-1">
            <FileDown size={14} /> 匯出記錄
            {selectedNumbers.size > 0 && <span className="badge badge-sm badge-primary">{selectedNumbers.size}</span>}
          </button>
          <button onClick={handleExportAndArchive} disabled={selectedNumbers.size === 0} className="btn btn-secondary btn-sm gap-1">
            <Archive size={14} /> 匯出記錄並存查
            {selectedNumbers.size > 0 && <span className="badge badge-sm">{selectedNumbers.size}</span>}
          </button>
          <button onClick={() => setShowArchivedDialog(true)} className="btn btn-outline btn-sm gap-1">
            <ArchiveRestore size={14} /> 顯示已存查
          </button>
          {selectedNumbers.size > 0 && (
            <span className="text-sm text-base-content/60">
              已選 {selectedNumbers.size} 筆
            </span>
          )}
        </div>
      )}

      {/* Grid */}
      <div className="card bg-base-100 shadow p-2" data-tour="rental-table">
        <DataGrid<RentalGroup>
          rowData={groups}
          columnDefs={columnDefs}
          loading={loading}
          getRowId={(p) => String(p.data.rental_number)}
          overlayNoRowsTemplate={`<span class="opacity-50">尚無租借記錄</span>`}
          // DataGrid gives every column flex: 1 and minWidth: 80 by default; here only the columns that say
          // so stretch (in proportion), each down to its own minimum, so that from about
          // 1280px wide everything fits without scrolling behind the pinned 操作 column.
          defaultColDef={{ flex: 0, minWidth: 40 }}
          onGridReady={onGridReady}
          onColumnVisible={saveColumnState}
          onColumnMoved={saveColumnState}
          onColumnResized={(e) => { if (e.finished) saveColumnState(); }}
          masterDetail
          detailCellRenderer={RentalDetailCard}
          // AG Grid defaults the detail row slot to 300px, which would clip a
          // long list of assets; auto-fit lets the card take the height it needs.
          detailRowAutoHeight
          getRowClass={(p) => p.data?.is_archived ? "opacity-50" : ""}
        />
      </div>
      </>
      )}
      <ArchivedRentalsDialog open={showArchivedDialog} onClose={() => setShowArchivedDialog(false)} onRestored={loadRentals} />
      {/* Return checklist dialog — items resolved dynamically per分類 (Phase 2a) */}
      <dialog className={`modal ${returnGroup ? "modal-open" : ""}`}>
        <div className="modal-box">
          <h3 className="font-bold text-lg">{returnStage === "submit" ? "歸還回報" : "歸還核對"}</h3>
          <p className="text-sm text-base-content/60 mt-1">
            {returnStage === "submit"
              ? "請在裝置還在您手上時填寫以下項目（整批裝置），送出後由保管人核對"
              : "請核對借用人回報的內容（可修正）後完成歸還（整批裝置）"}
          </p>

          {returnStage === "verify" && returnGroup?.daily_tracking_required && verifyDailyReports.length > 0 && (
            <div className="mt-4 border border-base-300 rounded p-2">
              <p className="text-xs font-medium opacity-70 mb-1">每日回報紀錄</p>
              <div className="space-y-1">
                {verifyDailyReports.map((rep) => (
                  <div key={rep.id} className="flex items-center gap-2 text-xs">
                    <span className="font-mono">{rep.report_date}</span>
                    {rep.backfill_reason ? (
                      <span className="badge badge-warning badge-xs" title={rep.backfill_reason}>補登</span>
                    ) : (
                      <span className="badge badge-ghost badge-xs">即時</span>
                    )}
                    <span className="opacity-70">{JSON.stringify(rep.checklist)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {returnItemsLoading ? (
            <div className="flex justify-center py-8"><span className="loading loading-spinner"></span></div>
          ) : returnItems.length === 0 ? (
            <p className="text-sm text-base-content/50 py-4 text-center">此分類沒有設定歸還清點項目</p>
          ) : (
            <div className="mt-4">
              <ChecklistFields
                items={returnItems}
                values={returnValues}
                onChange={(key, v) => setReturnValues((prev) => ({ ...prev, [key]: v }))}
                rentalNumber={returnGroup!.rental_number}
                onUploadPhoto={uploadChecklistPhoto}
              />
            </div>
          )}

          <div className="form-control mt-4">
            <label className="label"><span className="label-text text-sm">備註（選填）</span></label>
            <textarea
              value={returnNotes}
              onChange={(e) => setReturnNotes(e.target.value)}
              placeholder="記錄裝置狀況、損壞情形等"
              className="textarea textarea-bordered textarea-sm"
              rows={2}
            />
          </div>

          {isOverdueVerify && (
            <div className="form-control mt-3">
              <label className="label">
                <span className="label-text text-sm">逾期原因（必填）</span>
                <span className="label-text-alt opacity-60">已超過預計歸還日期 {returnGroup?.expected_return}</span>
              </label>
              <textarea
                value={crossDayReason}
                onChange={(e) => setCrossDayReason(e.target.value)}
                placeholder="例如：交通延誤，隔天才歸還"
                className="textarea textarea-bordered textarea-sm"
                rows={2}
              />
            </div>
          )}

          {!allRequiredFilled && (
            <div role="alert" className="alert alert-warning mt-4 py-2">
              <span className="text-sm">請完成所有必填清點項目</span>
            </div>
          )}

          <div className="modal-action">
            <button className="btn btn-sm" onClick={closeReturnDialog}>取消</button>
            <button
              className="btn btn-warning btn-sm gap-1"
              disabled={!allRequiredFilled || (isOverdueVerify && !crossDayReason.trim())}
              onClick={confirmReturn}
            >
              <RotateCcw size={14} /> {returnStage === "submit" ? "送出回報" : "確認歸還"}
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button onClick={closeReturnDialog}>close</button>
        </form>
      </dialog>

      {/* Daily report dialog（逐日追蹤分類） */}
      <dialog className={`modal ${dailyReportGroup ? "modal-open" : ""}`}>
        <div className="modal-box">
          <h3 className="font-bold text-lg">每日回報</h3>
          <p className="text-sm text-base-content/60 mt-1">
            單號 {dailyReportGroup?.rental_number}，記錄今天（或補登遺漏的一天）的檢查項目
          </p>

          <div className="form-control mt-4">
            <label className="label"><span className="label-text text-sm">回報日期</span></label>
            <select
              value={dailyReportDate}
              onChange={(e) => setDailyReportDate(e.target.value)}
              className="select select-bordered select-sm"
            >
              {!dailyReportExistingDates.includes(todayStr()) && (
                <option value={todayStr()}>今天（{todayStr()}）</option>
              )}
              <option value="" disabled>— 或補登遺漏的一天 —</option>
              {dailyReportGroup && dailyReportGroup.borrow_date && (() => {
                const start = new Date(dailyReportGroup.borrow_date);
                const end = dailyReportGroup.expected_return ? new Date(dailyReportGroup.expected_return) : new Date();
                const today = todayStr();
                const options: string[] = [];
                for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
                  const s = d.toISOString().slice(0, 10);
                  if (s < today && !dailyReportExistingDates.includes(s)) options.push(s);
                }
                return options.map((s) => <option key={s} value={s}>補登 {s}</option>);
              })()}
            </select>
          </div>

          <div className="mt-3">
            {dailyReportItemsLoading ? (
              <div className="flex justify-center py-8"><span className="loading loading-spinner"></span></div>
            ) : dailyReportItems.length === 0 ? (
              <p className="text-sm text-base-content/50 py-4 text-center">此分類沒有設定檢查清單項目</p>
            ) : (
              <ChecklistFields
                items={dailyReportItems}
                values={dailyReportValues}
                onChange={(key, v) => setDailyReportValues((prev) => ({ ...prev, [key]: v }))}
                rentalNumber={dailyReportGroup!.rental_number}
                onUploadPhoto={uploadChecklistPhoto}
              />
            )}
          </div>

          {isDailyReportBackfill && (
            <div className="form-control mt-3">
              <label className="label"><span className="label-text text-sm">補登原因（必填）</span></label>
              <textarea
                value={dailyReportBackfillReason}
                onChange={(e) => setDailyReportBackfillReason(e.target.value)}
                placeholder="例如：忘記填，事後回想"
                className="textarea textarea-bordered textarea-sm"
                rows={2}
              />
            </div>
          )}

          <div className="modal-action">
            <button className="btn btn-sm" onClick={closeDailyReportDialog}>取消</button>
            <button
              className="btn btn-primary btn-sm gap-1"
              disabled={dailyReportSubmitting || !dailyReportDate || !dailyReportRequiredFilled || (isDailyReportBackfill && !dailyReportBackfillReason.trim())}
              onClick={confirmDailyReport}
            >
              {dailyReportSubmitting && <span className="loading loading-spinner loading-xs"></span>}
              <Gauge size={14} /> 送出回報
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button onClick={closeDailyReportDialog}>close</button>
        </form>
      </dialog>

      {/* 續借申請 dialog */}
      <dialog className={`modal ${extendGroup ? "modal-open" : ""}`}>
        <div className="modal-box">
          <h3 className="font-bold text-lg">申請續借</h3>
          <p className="text-sm text-base-content/60 mt-1">
            單號 {extendGroup?.rental_number}，目前預計歸還 {extendGroup?.expected_return || "-"}。送出後需經保管人／管理員審核，核准前預計歸還日不會改變。
          </p>

          <div className="form-control mt-4">
            <label className="label"><span className="label-text text-sm">續借至</span></label>
            <input
              type="date"
              value={extendDate}
              min={extendMinDate}
              onChange={(e) => setExtendDate(e.target.value)}
              className="input input-bordered input-sm"
            />
          </div>

          <div className="form-control mt-3">
            <label className="label"><span className="label-text text-sm">續借原因（必填）</span></label>
            <textarea
              value={extendReason}
              onChange={(e) => setExtendReason(e.target.value)}
              placeholder="例如：出差行程延後"
              className="textarea textarea-bordered textarea-sm"
              rows={3}
            />
          </div>

          <div className="modal-action">
            <button className="btn btn-sm" onClick={() => setExtendGroup(null)}>取消</button>
            <button
              className="btn btn-primary btn-sm gap-1"
              disabled={extendSubmitting || !extendDate || extendDate < extendMinDate || !extendReason.trim()}
              onClick={confirmExtend}
            >
              {extendSubmitting && <span className="loading loading-spinner loading-xs"></span>}
              <CalendarPlus size={14} /> 送出申請
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button onClick={() => setExtendGroup(null)}>close</button>
        </form>
      </dialog>

      {/* 續借審核 dialog（保管人／管理員） */}
      <dialog className={`modal ${reviewGroup?.pending_extension ? "modal-open" : ""}`}>
        <div className="modal-box">
          <h3 className="font-bold text-lg">審核續借</h3>
          <p className="text-sm text-base-content/60 mt-1">
            單號 {reviewGroup?.rental_number}・借用人 {reviewGroup?.borrower_name}
          </p>

          <div className="mt-4 rounded-lg border border-base-300 p-3 space-y-2 text-sm">
            <div>
              預計歸還：<span className="font-mono">{reviewGroup?.pending_extension?.previous_expected_return}</span>
              <ArrowRight size={14} className="inline mx-1" />
              <span className="font-mono font-bold">{reviewGroup?.pending_extension?.requested_expected_return}</span>
            </div>
            <div className="whitespace-pre-wrap">原因：{reviewGroup?.pending_extension?.reason}</div>
            <div className="text-xs opacity-60">申請人：{reviewGroup?.pending_extension?.requested_by_name}</div>
          </div>

          <div className="form-control mt-3">
            <label className="label"><span className="label-text text-sm">審核備註（選填，會寄給借用人）</span></label>
            <textarea
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              className="textarea textarea-bordered textarea-sm"
              rows={2}
            />
          </div>

          <div className="modal-action">
            <button className="btn btn-sm" onClick={() => setReviewGroup(null)}>取消</button>
            <button className="btn btn-error btn-sm gap-1" disabled={reviewSubmitting} onClick={() => decideExtension("reject")}>
              <AlertCircle size={14} /> 拒絕
            </button>
            <button className="btn btn-success btn-sm gap-1" disabled={reviewSubmitting} onClick={() => decideExtension("approve")}>
              {reviewSubmitting && <span className="loading loading-spinner loading-xs"></span>}
              <CheckCircle size={14} /> 核准
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button onClick={() => setReviewGroup(null)}>close</button>
        </form>
      </dialog>

      {/* 分類注意事項同意 dialog（Phase 3）——攔截提交，須全部勾選同意才能繼續 */}
      <dialog className={`modal ${noticePending.length > 0 ? "modal-open" : ""}`}>
        <div className="modal-box max-w-xl">
          <h3 className="font-bold text-lg">請詳閱以下注意事項</h3>
          <p className="text-sm text-base-content/60 mt-1">此次租借涉及的分類設有使用須知，需全部閱讀並同意才能送出申請</p>

          <div className="space-y-3 mt-4 max-h-[50vh] overflow-y-auto">
            {noticePending.map((n) => (
              <div key={n.category_id} className="p-3 rounded border border-base-300">
                <div
                  className="text-sm [&_img]:max-w-full [&_img]:rounded [&_p]:my-1"
                  dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(n.content) }}
                />
                <label className="flex items-center gap-2 text-sm mt-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={!!noticeAgreed[n.category_id]}
                    onChange={(e) => setNoticeAgreed((prev) => ({ ...prev, [n.category_id]: e.target.checked }))}
                  />
                  我已閱讀並同意
                </label>
              </div>
            ))}
          </div>

          <div className="modal-action">
            <button className="btn btn-sm" onClick={() => setNoticePending([])}>{t("common.cancel")}</button>
            <button
              className="btn btn-primary btn-sm gap-1"
              disabled={noticeSubmitting || !allNoticesAgreed}
              onClick={confirmNoticesAndCreate}
            >
              {noticeSubmitting && <span className="loading loading-spinner loading-xs"></span>}
              同意並送出申請
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button onClick={() => setNoticePending([])}>close</button>
        </form>
      </dialog>
    </div>
  );
}
