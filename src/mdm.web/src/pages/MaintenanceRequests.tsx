import { useState, useEffect, useMemo } from "react";
import { useAuthStore } from "../stores/authStore";
import { useModulePermission } from "../hooks/useModulePermission";
import { AssetPicker } from "../components/AssetPicker";
import apiClient from "../lib/apiClient";
import { useDialog } from "../components/DialogProvider";
import {
  Check, X, RotateCcw, Clock, PenLine,
  CheckCircle, AlertCircle, FileDown, Wrench, ShieldAlert,
} from "lucide-react";
import type { ColDef, ICellRendererParams } from "ag-grid-enterprise";
import { DataGrid } from "../components/DataGrid";

interface MaintenanceRequest {
  id: string;
  request_number: number;
  asset_id: string;
  asset_name: string;
  asset_number: string;
  applicant_id: string;
  applicant_name: string;
  reason: string;
  vendor: string;
  technician: string;
  checkout_date: string | null;
  return_date: string | null;
  process_notes: string;
  status: string;
  handler_id?: string;
  handler_name: string;
  supervisor_id?: string;
  supervisor_name: string;
  reject_reason: string;
  is_archived: boolean;
  contains_sensitive_data: boolean;
  vendor_nda_ref: string;
  data_wiped_before_checkout: boolean;
  loaner_info: string;
  loaner_provided_date: string | null;
  loaner_security_checked: boolean;
  loaner_returned_date: string | null;
}

interface UserOption {
  id: string;
  username: string;
  display_name: string;
}

// One申請單號 (request_number) can cover multiple assets, which arrive from
// the API as one flat row per asset all sharing the same request_number —
// mirrors how Rentals groups by rental_number. Group them so the grid shows
// one row per application with an expandable asset list, instead of
// repeating the same request-level fields once per asset.
interface MaintenanceGroup {
  request_number: number;
  requests: MaintenanceRequest[];
  applicant_name: string;
  reason: string;
  vendor: string;
  technician: string;
  checkout_date: string | null;
  return_date: string | null;
  status: string;
  handler_name: string;
  supervisor_name: string;
  is_archived: boolean;
  contains_sensitive_data: boolean;
  loaner_info: string;
}

function groupByRequestNumber(requests: MaintenanceRequest[]): MaintenanceGroup[] {
  const map = new Map<number, MaintenanceRequest[]>();
  for (const r of requests) {
    const list = map.get(r.request_number) || [];
    list.push(r);
    map.set(r.request_number, list);
  }
  const groups: MaintenanceGroup[] = [];
  for (const [num, items] of map) {
    const first = items[0];
    groups.push({
      request_number: num,
      requests: items,
      applicant_name: first.applicant_name,
      reason: first.reason,
      vendor: first.vendor,
      technician: first.technician,
      checkout_date: first.checkout_date,
      return_date: first.return_date,
      status: first.status,
      handler_name: first.handler_name,
      supervisor_name: first.supervisor_name,
      is_archived: first.is_archived,
      contains_sensitive_data: first.contains_sensitive_data,
      loaner_info: first.loaner_info,
    });
  }
  groups.sort((a, b) => b.request_number - a.request_number);
  return groups;
}

const statusConfig: Record<string, { label: string; badge: string; icon: React.ReactNode }> = {
  pending:        { label: "待承辦",   badge: "badge-warning", icon: <Clock size={14} /> },
  handler_signed: { label: "待主管核准", badge: "badge-info",    icon: <PenLine size={14} /> },
  approved:       { label: "維修中",   badge: "badge-success", icon: <Wrench size={14} /> },
  returned:       { label: "已歸還",   badge: "badge-ghost",   icon: <RotateCcw size={14} /> },
  rejected:       { label: "已拒絕",   badge: "badge-error",   icon: <X size={14} /> },
};

async function downloadExportExcel(status: string) {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  const resp = await apiClient.get(`/api/maintenance-requests-export?${params}`, { responseType: "blob" });
  const url = URL.createObjectURL(resp.data);
  const a = document.createElement("a");
  a.href = url;
  const disposition = resp.headers["content-disposition"] || "";
  const match = disposition.match(/filename="?([^"]+)"?/);
  a.download = match?.[1] || `設備維修申請_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function MaintenanceRequests() {
  const { user } = useAuthStore();
  const perm = useModulePermission("maintenance");
  const dialog = useDialog();

  const [requests, setRequests] = useState<MaintenanceRequest[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);

  // Create form
  const [selectedAssets, setSelectedAssets] = useState<string[]>([]);
  const [applicantId, setApplicantId] = useState("");
  const [reason, setReason] = useState("");
  const [vendor, setVendor] = useState("");
  const [technician, setTechnician] = useState("");
  const [checkoutDate, setCheckoutDate] = useState("");
  const [returnDatePlanned, setReturnDatePlanned] = useState("");
  const [containsSensitiveData, setContainsSensitiveData] = useState(false);
  const [vendorNdaRef, setVendorNdaRef] = useState("");

  // Approve dialog
  const [approveTarget, setApproveTarget] = useState<MaintenanceRequest | null>(null);
  const [approveCheckoutDate, setApproveCheckoutDate] = useState("");
  const [approveDataWiped, setApproveDataWiped] = useState(false);
  const [approveLoanerInfo, setApproveLoanerInfo] = useState("");
  const [approveLoanerProvidedDate, setApproveLoanerProvidedDate] = useState("");
  const [approveLoanerSecurityChecked, setApproveLoanerSecurityChecked] = useState(false);

  // Return dialog
  const [returnTarget, setReturnTarget] = useState<MaintenanceRequest | null>(null);
  const [returnDate, setReturnDate] = useState("");
  const [processNotes, setProcessNotes] = useState("");
  const [loanerReturnedDate, setLoanerReturnedDate] = useState("");

  // Reject dialog
  const [rejectTarget, setRejectTarget] = useState<MaintenanceRequest | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const groups = useMemo(() => groupByRequestNumber(requests), [requests]);
  const [view, setView] = useState<"queue" | "list">(() => (localStorage.getItem("maint.view") as "queue" | "list") || "queue");
  const setViewMode = (v: "queue" | "list") => { setView(v); localStorage.setItem("maint.view", v); };
  const [chip, setChip] = useState<string>("mine");
  const [openNo, setOpenNo] = useState<number | null>(null);
  const isMine = (g: MaintenanceGroup) =>
    (g.status === "pending" && perm.canOperate) ||
    (g.status === "handler_signed" && perm.canApprove) ||
    (g.status === "approved" && perm.canOperate);
  const chipDefs = [
    { key: "mine", label: "需要你處理", dot: "bg-neutral" },
    { key: "pending", label: "待承辦", dot: "bg-warning" },
    { key: "handler_signed", label: "待主管核准", dot: "bg-info" },
    { key: "approved", label: "維修中", dot: "bg-success" },
    { key: "returned", label: "已歸還", dot: "bg-base-content/40" },
    { key: "rejected", label: "已拒絕", dot: "bg-error" },
  ];
  const chipCount = (key: string) => groups.filter((g) => (key === "mine" ? isMine(g) : g.status === key)).length;
  const queue = groups.filter((g) => (chip === "mine" ? isMine(g) : g.status === chip));
  const openGroup = groups.find((g) => g.request_number === openNo) ?? null;

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await apiClient.get("/api/maintenance-requests", {
        params: { status: statusFilter, show_archived: showArchived ? "true" : "" },
      });
      setRequests(data.requests || []);
    } catch (err) { console.error("Load maintenance requests:", err); }
    finally { setLoading(false); }
  };

  const loadUsers = async () => {
    try {
      const { data } = await apiClient.get("/api/users-list");
      setUsers(data.users || []);
    } catch { /* */ }
  };

  useEffect(() => { load(); }, [statusFilter, showArchived]);
  useEffect(() => { loadUsers(); }, []);

  useEffect(() => {
    if (!perm.canOperate && user?.id && !applicantId) {
      setApplicantId(user.id);
    }
  }, [perm.canOperate, user, applicantId]);

  const resetCreateForm = () => {
    setSelectedAssets([]);
    setApplicantId("");
    setReason("");
    setVendor("");
    setTechnician("");
    setCheckoutDate("");
    setReturnDatePlanned("");
    setContainsSensitiveData(false);
    setVendorNdaRef("");
  };

  const handleCreate = async () => {
    if (!applicantId || selectedAssets.length === 0) return;
    setCreating(true);
    try {
      await apiClient.post("/api/maintenance-requests", {
        asset_ids: selectedAssets,
        applicant_id: applicantId,
        reason, vendor, technician,
        checkout_date: checkoutDate || null,
        return_date: returnDatePlanned || null,
        contains_sensitive_data: containsSensitiveData,
        vendor_nda_ref: vendorNdaRef,
      });
      setShowCreate(false);
      resetCreateForm();
      load();
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { error?: string } } })?.response?.data;
      await dialog.error(resp?.error || (err instanceof Error ? err.message : "建立失敗"));
    } finally { setCreating(false); }
  };

  const doAction = async (req: MaintenanceRequest, action: "sign" | "reject") => {
    const labels: Record<string, string> = { sign: "承辦人員簽核，確認受理此維修申請？" };
    if (action === "sign") {
      if (!(await dialog.confirm(labels.sign))) return;
      try {
        await apiClient.post(`/api/maintenance-requests/${req.id}/sign`);
        load();
      } catch (err) {
        await dialog.error("操作失敗: " + (err instanceof Error ? err.message : ""));
      }
      return;
    }
    setRejectTarget(req);
    setRejectReason("");
  };

  const openApprove = (req: MaintenanceRequest) => {
    setApproveTarget(req);
    setApproveCheckoutDate(req.checkout_date || new Date().toISOString().slice(0, 10));
    setApproveDataWiped(false);
    setApproveLoanerInfo("");
    setApproveLoanerProvidedDate("");
    setApproveLoanerSecurityChecked(false);
  };

  const confirmApprove = async () => {
    if (!approveTarget) return;
    try {
      await apiClient.post(`/api/maintenance-requests/${approveTarget.id}/approve`, {
        checkout_date: approveCheckoutDate || null,
        data_wiped_before_checkout: approveDataWiped,
        loaner_info: approveLoanerInfo,
        loaner_provided_date: approveLoanerProvidedDate || null,
        loaner_security_checked: approveLoanerSecurityChecked,
      });
      setApproveTarget(null);
      load();
    } catch (err) {
      await dialog.error("核准失敗: " + (err instanceof Error ? err.message : ""));
    }
  };

  const openReturn = (req: MaintenanceRequest) => {
    setReturnTarget(req);
    setReturnDate(new Date().toISOString().slice(0, 10));
    setProcessNotes("");
    setLoanerReturnedDate(req.loaner_info ? new Date().toISOString().slice(0, 10) : "");
  };

  const confirmReturn = async () => {
    if (!returnTarget) return;
    try {
      await apiClient.post(`/api/maintenance-requests/${returnTarget.id}/return`, {
        return_date: returnDate || null,
        process_notes: processNotes,
        loaner_returned_date: loanerReturnedDate || null,
      });
      setReturnTarget(null);
      load();
    } catch (err) {
      await dialog.error("歸還失敗: " + (err instanceof Error ? err.message : ""));
    }
  };

  const confirmReject = async () => {
    if (!rejectTarget) return;
    try {
      await apiClient.post(`/api/maintenance-requests/${rejectTarget.id}/reject`, { reason: rejectReason });
      setRejectTarget(null);
      load();
    } catch (err) {
      await dialog.error("拒絕失敗: " + (err instanceof Error ? err.message : ""));
    }
  };

  const columnDefs = useMemo<ColDef<MaintenanceGroup>[]>(() => {
    const defs: ColDef<MaintenanceGroup>[] = [];
    defs.push({
      headerName: "",
      colId: "expand",
      width: 44,
      sortable: false,
      filter: false,
      resizable: false,
      cellRenderer: "agGroupCellRenderer",
      cellRendererParams: { suppressCount: true },
      cellRendererSelector: (p) => p.data!.requests.length > 1
        ? { component: "agGroupCellRenderer", params: { suppressCount: true } }
        : undefined,
    });
    defs.push({ headerName: "申請單號", field: "request_number", width: 100, cellClass: "font-mono text-sm font-medium" });
    defs.push({
      headerName: "設備", colId: "asset", minWidth: 180,
      valueGetter: (p) => {
        const r = p.data?.requests[0];
        return r?.asset_name || r?.asset_number || "";
      },
      cellRenderer: (p: ICellRendererParams<MaintenanceGroup>) => {
        const first = p.data!.requests[0];
        const primary = first.asset_name || first.asset_number || "-";
        const secondary = first.asset_number;
        return p.data!.requests.length > 1 ? (
          <div>
            <span className="font-medium">{primary}</span>
            <span className="badge badge-sm badge-outline ml-1">共 {p.data!.requests.length} 件</span>
          </div>
        ) : (
          <div>
            <div className="font-medium">{primary}</div>
            <div className="text-xs opacity-50 font-mono">{secondary}</div>
          </div>
        );
      },
    });
    defs.push({ headerName: "申請人員", field: "applicant_name", width: 110 });
    defs.push({ headerName: "申請原因", field: "reason", minWidth: 140, valueFormatter: (p) => p.value || "-" });
    defs.push({ headerName: "維修廠商", field: "vendor", width: 120, valueFormatter: (p) => p.value || "-" });
    defs.push({ headerName: "維修人員", field: "technician", width: 110, valueFormatter: (p) => p.value || "-" });
    defs.push({ headerName: "攜出日期", field: "checkout_date", width: 110, valueFormatter: (p) => p.value || "-" });
    defs.push({ headerName: "歸還日期", field: "return_date", width: 110, valueFormatter: (p) => p.value || "-" });
    defs.push({
      headerName: "狀態", field: "status", width: 120,
      cellRenderer: (p: ICellRendererParams<MaintenanceGroup>) => {
        const sc = statusConfig[p.value as string] || statusConfig.pending;
        return <span className={`badge badge-sm gap-1 ${sc.badge}`}>{sc.icon} {sc.label}</span>;
      },
    });
    defs.push({ headerName: "承辦人員", field: "handler_name", width: 110, valueFormatter: (p) => p.value || "-" });
    defs.push({ headerName: "權責主管", field: "supervisor_name", width: 110, valueFormatter: (p) => p.value || "-" });
    defs.push({
      headerName: "含機敏資料", field: "contains_sensitive_data", width: 110,
      cellRenderer: (p: ICellRendererParams<MaintenanceGroup>) =>
        p.value ? <span className="badge badge-sm badge-error">是</span> : <span className="badge badge-sm badge-ghost">否</span>,
    });
    defs.push({ headerName: "替代機資訊", field: "loaner_info", minWidth: 140, valueFormatter: (p) => p.value || "-" });
    defs.push({
      headerName: "操作", colId: "actions", width: 220, pinned: "right", sortable: false, filter: false,
      cellRenderer: (p: ICellRendererParams<MaintenanceGroup>) => {
        const req = p.data!.requests[0];
        return (
          <div className="flex gap-1 h-full items-center">
            {req.status === "pending" && perm.canOperate && (
              <>
                <button onClick={() => doAction(req, "sign")} className="btn btn-info btn-xs gap-1"><Check size={12} /> 承辦</button>
                <button onClick={() => doAction(req, "reject")} className="btn btn-error btn-xs gap-1"><AlertCircle size={12} /> 拒絕</button>
              </>
            )}
            {req.status === "handler_signed" && perm.canApprove && (
              <>
                <button onClick={() => openApprove(req)} className="btn btn-success btn-xs gap-1"><CheckCircle size={12} /> 核准</button>
                <button onClick={() => doAction(req, "reject")} className="btn btn-error btn-xs gap-1"><AlertCircle size={12} /> 拒絕</button>
              </>
            )}
            {req.status === "approved" && perm.canOperate && (
              <button onClick={() => openReturn(req)} className="btn btn-warning btn-xs gap-1"><RotateCcw size={12} /> 歸還</button>
            )}
          </div>
        );
      },
    });
    return defs;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perm.canOperate, perm.canApprove]);

  const detailCellRendererParams = useMemo(() => ({
    detailGridOptions: {
      columnDefs: [
        { headerName: "#", valueGetter: (p: any) => (p.node?.rowIndex ?? 0) + 1, width: 60 },
        { headerName: "設備名稱", flex: 1, valueGetter: (p: any) => p.data?.asset_name || "-" },
        { headerName: "設備編號", flex: 1, cellClass: "font-mono text-xs", valueGetter: (p: any) => p.data?.asset_number || "-" },
      ] as ColDef<MaintenanceRequest>[],
      defaultColDef: { sortable: false, filter: false, resizable: true },
      domLayout: "autoHeight" as const,
      headerHeight: 32,
      rowHeight: 32,
    },
    getDetailRowData: (p: any) => { p.successCallback((p.data as MaintenanceGroup).requests); },
  }), []);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[26px] font-bold">設備維修申請</h1>
          <span className="num text-[15px] text-base-content/55">{groups.length}</span>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          <div className="h-9 p-[3px] border border-base-300 rounded-[10px] flex gap-0.5 bg-base-100 text-[13px]">
            <button onClick={() => setViewMode("queue")} className={`px-2.5 rounded-[7px] ${view === "queue" ? "bg-neutral text-neutral-content" : "text-base-content/60"}`}>待辦</button>
            <button onClick={() => setViewMode("list")} className={`px-2.5 rounded-[7px] ${view === "list" ? "bg-neutral text-neutral-content" : "text-base-content/60"}`}>列表</button>
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="select select-bordered select-sm">
            <option value="">全部狀態</option>
            <option value="pending">待承辦</option>
            <option value="handler_signed">待主管核准</option>
            <option value="approved">維修中</option>
            <option value="returned">已歸還</option>
            <option value="rejected">已拒絕</option>
          </select>
          <label className="flex items-center gap-1.5 cursor-pointer text-sm">
            <input type="checkbox" className="checkbox checkbox-xs" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            顯示已封存
          </label>
          {perm.hasAccess && (
            <button onClick={() => downloadExportExcel(statusFilter)} className="btn btn-outline btn-sm gap-1">
              <FileDown size={14} /> 匯出 Excel
            </button>
          )}
          {perm.canRequest && (
            <button onClick={() => setShowCreate(true)} className="btn btn-primary btn-sm gap-1">
              <Wrench size={14} /> 新增維修申請
            </button>
          )}
        </div>
      </div>

      {showCreate && (
        <div className="card bg-base-100 shadow">
          <div className="card-body">
            <div className="flex items-center justify-between mb-2">
              <h2 className="card-title text-base">新增設備維修申請</h2>
              <button onClick={() => { setShowCreate(false); resetCreateForm(); }} className="btn btn-ghost btn-sm btn-circle"><X size={16} /></button>
            </div>
            <div className="space-y-4">
              <div className="form-control">
                <label className="label"><span className="label-text font-medium">設備名稱及編號</span></label>
                <AssetPicker selected={selectedAssets} onChange={setSelectedAssets} showFilters endpoint="/api/pickable-assets" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">申請人員</span></label>
                  {!perm.canOperate ? (
                    <input type="text" value={user?.display_name || user?.username || ""} className="input input-bordered input-sm" disabled />
                  ) : (
                    <select value={applicantId} onChange={(e) => setApplicantId(e.target.value)} className="select select-bordered select-sm">
                      <option value="">選擇使用者</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>{u.display_name || u.username}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">申請原因</span></label>
                  <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} className="input input-bordered input-sm" placeholder="故障描述、送修原因" />
                </div>
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">維修廠商</span></label>
                  <input type="text" value={vendor} onChange={(e) => setVendor(e.target.value)} className="input input-bordered input-sm" />
                </div>
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">維修人員</span></label>
                  <input type="text" value={technician} onChange={(e) => setTechnician(e.target.value)} className="input input-bordered input-sm" />
                </div>
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">預計攜出日期</span></label>
                  <input type="date" value={checkoutDate} onChange={(e) => setCheckoutDate(e.target.value)} className="input input-bordered input-sm" />
                </div>
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">預計歸還日期</span></label>
                  <input type="date" value={returnDatePlanned} onChange={(e) => setReturnDatePlanned(e.target.value)} className="input input-bordered input-sm" />
                </div>
                <div className="form-control">
                  <label className="label"><span className="label-text font-medium">廠商保密協議編號</span></label>
                  <input type="text" value={vendorNdaRef} onChange={(e) => setVendorNdaRef(e.target.value)} className="input input-bordered input-sm" placeholder="選填，作為稽核佐證" />
                </div>
                <div className="form-control justify-end">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" className="checkbox checkbox-sm" checked={containsSensitiveData} onChange={(e) => setContainsSensitiveData(e.target.checked)} />
                    <span className="label-text font-medium">設備內含機敏/個資資料</span>
                  </label>
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={handleCreate} disabled={creating || !applicantId || selectedAssets.length === 0} className="btn btn-success btn-sm gap-1">
                  {creating && <span className="loading loading-spinner loading-xs"></span>}
                  提交申請
                </button>
                <button onClick={() => { setShowCreate(false); resetCreateForm(); }} className="btn btn-ghost btn-sm">取消</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {view === "queue" ? (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_440px] gap-5 items-start">
          <div className="flex flex-col gap-4 min-w-0">
            <div className="flex flex-wrap gap-2 text-[13px]">
              {chipDefs.map((c) => {
                const active = chip === c.key;
                return (
                  <button
                    key={c.key}
                    onClick={() => setChip(c.key)}
                    className={`h-[30px] px-3 rounded-full flex items-center gap-[7px] border transition-colors ${active ? "bg-neutral text-neutral-content border-neutral" : "bg-base-100 border-base-300 text-base-content/75 hover:bg-base-200"}`}
                  >
                    <span className={`w-[7px] h-[7px] rounded-[3px] ${active ? "bg-neutral-content" : c.dot}`} />
                    {c.label}
                    <span className="num text-xs opacity-70">{chipCount(c.key)}</span>
                  </button>
                );
              })}
            </div>
            {loading && groups.length === 0 && <div className="py-12 flex justify-center"><span className="loading loading-spinner loading-lg" /></div>}
            {!loading && queue.length === 0 && <div className="fleet-card py-14 text-center text-base-content/50">目前沒有需要處理的項目</div>}
            <div className="flex flex-col gap-2.5">
              {queue.map((g) => {
                const sc = statusConfig[g.status] || statusConfig.pending;
                const sel = openGroup?.request_number === g.request_number;
                const assetsText = g.requests.map((r) => `${r.asset_number} ${r.asset_name}`.trim()).join("、");
                return (
                  <button
                    key={g.request_number}
                    onClick={() => setOpenNo(g.request_number)}
                    className={`text-left bg-base-100 rounded-[14px] px-[18px] py-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 border-[1.5px] transition-colors ${sel ? "border-primary" : "border-transparent hover:border-base-300"}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="num text-[13px] font-medium text-base-content/45">#{g.request_number}</span>
                      <span className="text-[15px] font-bold truncate">{assetsText || "—"}</span>
                    </div>
                    <span className={`badge badge-sm ${sc.badge} justify-self-end`}>{sc.label}</span>
                    <div className="text-[13.5px] text-base-content/70 col-span-2">{g.reason || "—"}</div>
                    <div className="text-[12.5px] text-base-content/45 flex gap-3.5 col-span-2">
                      <span>{g.applicant_name}</span>
                      {g.handler_name && <span>承辦 {g.handler_name} 已簽</span>}
                      {g.contains_sensitive_data && <span className="text-error flex items-center gap-1"><ShieldAlert size={13} />含機敏資料</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 右側：簽核進度與動作 */}
          <div className="fleet-card px-[30px] py-7 flex flex-col gap-[22px] xl:sticky xl:top-2 min-h-[420px]">
            {!openGroup ? (
              <div className="text-sm text-base-content/45 py-10 text-center">選一張維修單，查看簽核進度與可執行的動作</div>
            ) : (() => {
              const g = openGroup;
              const first = g.requests[0];
              const stageIdx = g.status === "pending" ? 1 : g.status === "handler_signed" ? 2 : g.status === "approved" ? 3 : g.status === "returned" ? 5 : 1;
              const steps = [
                { t: "申請送出", d: g.applicant_name },
                { t: "承辦簽核", d: g.handler_name ? `${g.handler_name}` : "" },
                { t: "權責主管核准", d: g.supervisor_name ? g.supervisor_name : (stageIdx === 2 ? "等待核准" : "") },
                { t: "攜出維修", d: g.checkout_date || "" },
                { t: "維修完成 · 歸還", d: g.return_date || "" },
              ];
              const rejected = g.status === "rejected";
              return (
                <>
                  <div className="flex justify-between items-start gap-3">
                    <div className="min-w-0">
                      <div className="num text-[13px] font-medium text-base-content/45">#{g.request_number}</div>
                      <div className="text-xl font-bold mt-0.5 break-words">
                        {g.requests.length > 1 ? `${first.asset_number} 等 ${g.requests.length} 項` : `${first.asset_number} ${first.asset_name}`}
                      </div>
                      <div className="text-[13.5px] text-base-content/55 mt-0.5">申請人 {g.applicant_name}</div>
                    </div>
                    <button onClick={() => setOpenNo(null)} className="text-base-content/45 hover:text-base-content"><X size={18} /></button>
                  </div>

                  {rejected ? (
                    <div className="p-3 rounded-xl bg-error/10 text-error text-sm">已拒絕{first.reject_reason ? `：${first.reject_reason}` : ""}</div>
                  ) : (
                    <div className="flex flex-col">
                      {steps.map((st, i) => {
                        const state = i < stageIdx ? "done" : i === stageIdx ? "now" : "todo";
                        return (
                          <div key={st.t} className="grid grid-cols-[28px_1fr] gap-3">
                            <div className="flex flex-col items-center">
                              <div className={`w-[22px] h-[22px] rounded-full flex items-center justify-center border-[1.5px] ${
                                state === "done" ? "bg-success border-success text-white" : state === "now" ? "bg-base-100 border-primary text-primary" : "bg-base-100 border-base-300 text-base-300"
                              }`}>
                                {state === "done" ? <Check size={12} /> : <span className="w-1.5 h-1.5 rounded-full bg-current" />}
                              </div>
                              {i < steps.length - 1 && <div className={`flex-1 w-[1.5px] min-h-4 ${state === "done" ? "bg-success" : "bg-base-300"}`} />}
                            </div>
                            <div className="pb-3.5 leading-snug">
                              <div className={`text-sm ${state === "now" ? "font-bold" : state === "done" ? "font-medium" : "text-base-content/45"}`}>{st.t}</div>
                              <div className="text-[12.5px] text-base-content/45">{st.d}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-x-5 gap-y-3.5 text-[13.5px]">
                    {[
                      ["維修原因", g.reason || "—"],
                      ["維修廠商", g.vendor || "—"],
                      ["維修人員", g.technician || "—"],
                      ["預計攜出", g.checkout_date || "—"],
                      ["預計歸還", g.return_date || "—"],
                      ["替代機", g.loaner_info || "—"],
                    ].map(([k, v]) => (
                      <div key={k}><div className="text-xs text-base-content/45 mb-0.5">{k}</div><div className="break-words">{v}</div></div>
                    ))}
                  </div>

                  {g.contains_sensitive_data && (
                    <div className="px-3.5 py-3 rounded-xl bg-error/10 text-error text-[13px] leading-relaxed flex gap-2.5">
                      <ShieldAlert size={16} className="mt-0.5 flex-none" />
                      <span>此設備含機敏資料，送修前請確認已備份並完成資料清除，或改用原廠到府維修。</span>
                    </div>
                  )}

                  <div className="flex gap-2.5 mt-auto">
                    {g.status === "pending" && perm.canOperate && (<>
                      <button onClick={() => doAction(first, "reject")} className="flex-1 h-11 rounded-[10px] border border-base-300 text-sm hover:bg-base-200">退回</button>
                      <button onClick={() => doAction(first, "sign")} className="flex-[2] h-11 rounded-[10px] bg-neutral text-neutral-content text-sm font-medium flex items-center justify-center gap-2"><PenLine size={15} />承辦簽核</button>
                    </>)}
                    {g.status === "handler_signed" && perm.canApprove && (<>
                      <button onClick={() => doAction(first, "reject")} className="flex-1 h-11 rounded-[10px] border border-base-300 text-sm hover:bg-base-200">退回</button>
                      <button onClick={() => openApprove(first)} className="flex-[2] h-11 rounded-[10px] bg-neutral text-neutral-content text-sm font-medium flex items-center justify-center gap-2"><PenLine size={15} />主管核准</button>
                    </>)}
                    {g.status === "approved" && perm.canOperate && (
                      <button onClick={() => openReturn(first)} className="flex-1 h-11 rounded-[10px] bg-neutral text-neutral-content text-sm font-medium flex items-center justify-center gap-2"><RotateCcw size={15} />登記歸還</button>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      ) : (
      <div className="card bg-base-100 p-2">
        <DataGrid<MaintenanceGroup>
          rowData={groups}
          columnDefs={columnDefs}
          loading={loading}
          getRowId={(p) => String(p.data.request_number)}
          overlayNoRowsTemplate={`<span class="opacity-50">尚無維修申請記錄</span>`}
          masterDetail
          isRowMaster={(data) => data.requests.length > 1}
          detailCellRendererParams={detailCellRendererParams}
          detailRowAutoHeight
          getRowClass={(p) => p.data?.is_archived ? "opacity-50" : ""}
        />
      </div>
      )}

      {/* Approve dialog */}
      <dialog className={`modal ${approveTarget ? "modal-open" : ""}`}>
        <div className="modal-box">
          <h3 className="font-bold text-lg">權責主管核准</h3>
          <p className="text-sm text-base-content/60 mt-1">核准後裝置將標記為維修中；以下為送修前的資安檢核</p>

          <div className="form-control mt-4">
            <label className="label"><span className="label-text text-sm">攜出日期</span></label>
            <input type="date" value={approveCheckoutDate} onChange={(e) => setApproveCheckoutDate(e.target.value)} className="input input-bordered input-sm" />
          </div>

          <label className="flex items-center gap-3 cursor-pointer p-2 mt-3 rounded hover:bg-base-200">
            <input
              type="checkbox"
              className="checkbox checkbox-sm checkbox-success"
              checked={approveDataWiped}
              onChange={(e) => setApproveDataWiped(e.target.checked)}
            />
            <span className="text-sm">送修前已備份／已清除機敏資料</span>
          </label>

          <div className="divider my-2 text-xs opacity-50">廠商替代機（若有提供）</div>

          <div className="form-control">
            <label className="label"><span className="label-text text-sm">替代機資訊（廠牌型號/序號）</span></label>
            <input type="text" value={approveLoanerInfo} onChange={(e) => setApproveLoanerInfo(e.target.value)} className="input input-bordered input-sm" placeholder="無提供則留空" />
          </div>
          {approveLoanerInfo && (
            <>
              <div className="form-control mt-3">
                <label className="label"><span className="label-text text-sm">替代機提供日期</span></label>
                <input type="date" value={approveLoanerProvidedDate} onChange={(e) => setApproveLoanerProvidedDate(e.target.value)} className="input input-bordered input-sm" />
              </div>
              <label className="flex items-center gap-3 cursor-pointer p-2 mt-2 rounded hover:bg-base-200">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm checkbox-success"
                  checked={approveLoanerSecurityChecked}
                  onChange={(e) => setApproveLoanerSecurityChecked(e.target.checked)}
                />
                <span className="text-sm">替代機已完成資安檢查（掃毒／病毒防護確認）</span>
              </label>
            </>
          )}

          <div className="modal-action">
            <button className="btn btn-sm" onClick={() => setApproveTarget(null)}>取消</button>
            <button className="btn btn-success btn-sm gap-1" onClick={confirmApprove}>
              <CheckCircle size={14} /> 確認核准
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button onClick={() => setApproveTarget(null)}>close</button>
        </form>
      </dialog>

      {/* Return dialog */}
      <dialog className={`modal ${returnTarget ? "modal-open" : ""}`}>
        <div className="modal-box">
          <h3 className="font-bold text-lg">設備歸還登記</h3>
          <p className="text-sm text-base-content/60 mt-1">記錄歸還日期與作業過程</p>
          <div className="form-control mt-4">
            <label className="label"><span className="label-text text-sm">歸還日期</span></label>
            <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className="input input-bordered input-sm" />
          </div>
          {returnTarget?.loaner_info && (
            <div className="form-control mt-3">
              <label className="label"><span className="label-text text-sm">替代機收回日期（{returnTarget.loaner_info}）</span></label>
              <input type="date" value={loanerReturnedDate} onChange={(e) => setLoanerReturnedDate(e.target.value)} className="input input-bordered input-sm" />
            </div>
          )}
          <div className="form-control mt-3">
            <label className="label"><span className="label-text text-sm">作業過程</span></label>
            <textarea
              value={processNotes}
              onChange={(e) => setProcessNotes(e.target.value)}
              placeholder="記錄維修內容、更換零件等"
              className="textarea textarea-bordered textarea-sm"
              rows={3}
            />
          </div>
          <div className="modal-action">
            <button className="btn btn-sm" onClick={() => setReturnTarget(null)}>取消</button>
            <button className="btn btn-warning btn-sm gap-1" onClick={confirmReturn}>
              <RotateCcw size={14} /> 確認歸還
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button onClick={() => setReturnTarget(null)}>close</button>
        </form>
      </dialog>

      {/* Reject dialog */}
      <dialog className={`modal ${rejectTarget ? "modal-open" : ""}`}>
        <div className="modal-box">
          <h3 className="font-bold text-lg">拒絕維修申請</h3>
          <div className="form-control mt-4">
            <label className="label"><span className="label-text text-sm">拒絕原因</span></label>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="textarea textarea-bordered textarea-sm"
              rows={2}
            />
          </div>
          <div className="modal-action">
            <button className="btn btn-sm" onClick={() => setRejectTarget(null)}>取消</button>
            <button className="btn btn-error btn-sm gap-1" onClick={confirmReject}>
              <X size={14} /> 確認拒絕
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button onClick={() => setRejectTarget(null)}>close</button>
        </form>
      </dialog>
    </div>
  );
}
