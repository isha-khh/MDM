import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDialog } from "../components/DialogProvider";
import { Link } from "react-router";
import { Search, Plus, Download, Filter, X, Edit3, Trash2, FileDown, Upload, UserCog, Repeat, Wrench, Pencil, Printer } from "lucide-react";
import type { ColDef, GridApi, GridReadyEvent, ICellRendererParams, ModelUpdatedEvent } from "ag-grid-enterprise";
import apiClient from "../lib/apiClient";
import { AssetForm } from "../components/AssetForm";
import { DataGrid } from "../components/DataGrid";
import { BatchEditAssetsDialog } from "../components/BatchEditAssetsDialog";
import { PrintLabelsDialog } from "../components/PrintLabelsDialog";
import { printAssetLabels } from "../lib/printAssetLabels";

interface AssetRow {
  id: string;
  device_udid: string | null;
  asset_number: string;
  name: string;
  spec: string;
  quantity: number;
  unit: string;
  acquired_date: string | null;
  unit_price: number;
  purpose: string;
  assigned_date: string | null;
  custodian_id: string | null;
  custodian_name: string;
  current_holder_id: string | null;
  current_holder_name: string;
  location: string;
  asset_category: string;
  category_id: string | null;
  category_name: string;
  asset_status: string;
  device_name: string;
  device_serial: string;
  notes: string;
  is_rentable: boolean;
}

interface CategoryOption { id: string; name: string; level: number; }
interface UserOption { id: string; username: string; display_name: string; }

const ASSET_STATUS_CONFIG: Record<string, { label: string; badge: string }> = {
  available:    { label: "可用",   badge: "badge-success" },
  rented:       { label: "借出",   badge: "badge-warning" },
  faulty:       { label: "故障",   badge: "badge-error" },
  repairing:    { label: "維修中", badge: "badge-info" },
  lost:         { label: "遺失",   badge: "badge-error" },
  retired:      { label: "報廢",   badge: "badge-ghost" },
  transferred:  { label: "移撥",   badge: "badge-ghost" },
};

const STATUS_CHIPS: { label: string; match: string[]; dot: string }[] = [
  { label: "全部", match: [], dot: "bg-base-content" },
  { label: "可用", match: ["available"], dot: "bg-success" },
  { label: "借出", match: ["rented"], dot: "bg-primary" },
  { label: "維修中", match: ["repairing"], dot: "bg-info" },
  { label: "故障", match: ["faulty"], dot: "bg-error" },
  { label: "遺失", match: ["lost"], dot: "bg-error" },
  { label: "報廢", match: ["retired"], dot: "bg-base-content/40" },
  { label: "移撥", match: ["transferred"], dot: "bg-base-content/40" },
];

export function AssetList() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [filterCategory, setFilterCategory] = useState("");
  const [filterCustodian, setFilterCustodian] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterLinked, setFilterLinked] = useState(""); // "mdm" | "standalone" | ""
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null); // asset id or "new"
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBatchEdit, setShowBatchEdit] = useState(false);
  const [showPrintLabels, setShowPrintLabels] = useState(false);
  const gridApiRef = useRef<GridApi<AssetRow> | null>(null);
  // IDs actually rendered by AG Grid right now — reflects BOTH our own
  // top-toolbar filters (search/category/custodian/status/linked) AND AG
  // Grid's own built-in per-column filters (enabled by DataGrid's default
  // colDef `filter: true`). `filtered` alone only tracks the former, which
  // let "select all" grab rows that were hidden by a column filter.
  const [visibleIds, setVisibleIds] = useState<string[]>([]);

  const syncVisibleIds = (api: GridApi<AssetRow>) => {
    const ids: string[] = [];
    api.forEachNodeAfterFilterAndSort((node) => {
      if (node.data) ids.push(node.data.id);
    });
    setVisibleIds((prev) => {
      // Bail out with the SAME reference when the content hasn't actually
      // changed. Without this, onModelUpdated -> setVisibleIds(newArray)
      // -> re-render -> columnDefs (depends on visibleIds) recomputes ->
      // DataGrid gets a new columnDefs array -> AG Grid reprocesses columns
      // -> fires onModelUpdated again -> repeat forever. React only bails
      // out of re-rendering when the updater returns the exact previous
      // reference, so this is what actually breaks the loop rather than
      // just making each iteration cheaper.
      if (prev.length === ids.length && prev.every((id, i) => id === ids[i])) {
        return prev;
      }
      return ids;
    });
  };

  const onGridReady = (e: GridReadyEvent<AssetRow>) => {
    gridApiRef.current = e.api;
    syncVisibleIds(e.api);
  };

  const onModelUpdated = (e: ModelUpdatedEvent<AssetRow>) => {
    syncVisibleIds(e.api);
  };

  const loadAssets = async () => {
    setLoading(true);
    try {
      const { data } = await apiClient.get("/api/assets");
      setAssets(data.assets || []);
    } catch (err) { console.error("Load assets:", err); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    loadAssets();
    apiClient.get("/api/categories").then(({ data }) => setCategories(data.categories || [])).catch(() => {});
    apiClient.get("/api/users-list").then(({ data }) => setUsers(data.users || [])).catch(() => {});
  }, []);

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      await dialog.error(t("assets.importBadFormat"));
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setImporting(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const { data } = await apiClient.post("/api/assets-import", form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const lines = [
        t("assets.importCreated", { count: data.created ?? 0 }),
        t("assets.importFailed", { count: data.failed ?? 0 }),
      ];
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        lines.push("");
        lines.push(...data.errors.slice(0, 20));
        if (data.errors.length > 20) lines.push(`… (+${data.errors.length - 20})`);
      }
      await dialog.alert(lines.join("\n"));
      loadAssets();
    } catch (err: any) {
      await dialog.error(t("assets.importError") + ": " + (err?.response?.data?.error || err?.message || ""));
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const deleteAsset = async (id: string) => {
    if (!(await dialog.confirm("確定要刪除此財產資訊？"))) return;
    try {
      await apiClient.delete(`/api/assets/${id}`);
      loadAssets();
    } catch { await dialog.error("刪除失敗"); }
  };

  const hasFilters = filterCategory || filterCustodian || filterStatus || filterLinked;
  const clearFilters = () => { setFilterCategory(""); setFilterCustodian(""); setFilterStatus(""); setFilterLinked(""); };

  // Client-side filtering
  const filtered = assets.filter((a) => {
    if (search) {
      const q = search.toLowerCase();
      if (
        !a.asset_number.toLowerCase().includes(q) &&
        !a.name.toLowerCase().includes(q) &&
        !a.custodian_name.toLowerCase().includes(q) &&
        !(a.device_name || "").toLowerCase().includes(q) &&
        !(a.device_serial || "").toLowerCase().includes(q) &&
        !a.spec.toLowerCase().includes(q)
      ) return false;
    }
    if (filterCategory && a.category_id !== filterCategory) return false;
    if (filterCustodian && a.custodian_id !== filterCustodian) return false;
    if (filterStatus && a.asset_status !== filterStatus) return false;
    if (filterLinked === "mdm" && !a.device_udid) return false;
    if (filterLinked === "standalone" && a.device_udid) return false;
    return true;
  });

  const categoryOptions = categories.map((c) => ({
    ...c,
    label: "\u00A0\u00A0".repeat(c.level) + c.name,
  }));

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  // 列印已勾選資產的財產標籤（A4、3 欄 × 8 列），startCell 為第一頁從第幾格開始。
  // 順序跟著表格目前的排序，被篩選隱藏但仍勾選的排在後面。
  const printSelectedLabels = async (startCell: number) => {
    const byId = new Map(assets.map((a) => [a.id, a]));
    const ordered = [
      ...visibleIds.filter((id) => selectedIds.has(id)),
      ...Array.from(selectedIds).filter((id) => !visibleIds.includes(id)),
    ]
      .map((id) => byId.get(id))
      .filter((a): a is AssetRow => !!a);
    if (ordered.length === 0) return;
    setShowPrintLabels(false);
    await printAssetLabels(ordered, startCell);
  };

  const columnDefs = useMemo<ColDef<AssetRow>[]>(() => [
    {
      headerName: "",
      colId: "select",
      width: 44,
      pinned: "left",
      sortable: false,
      filter: false,
      resizable: false,
      headerComponent: () => (
        <input
          type="checkbox"
          className="checkbox checkbox-xs"
          checked={visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id))}
          onChange={toggleSelectAllVisible}
        />
      ),
      cellRenderer: (p: ICellRendererParams<AssetRow>) => (
        <input
          type="checkbox"
          className="checkbox checkbox-xs"
          checked={selectedIds.has(p.data!.id)}
          onChange={() => toggleSelect(p.data!.id)}
        />
      ),
    },
    {
      headerName: t("assets.assetNumber"),
      field: "asset_number",
      width: 140,
      cellClass: "font-mono text-xs",
      valueFormatter: (p) => p.value || "-",
    },
    {
      headerName: t("assets.name"),
      field: "name",
      minWidth: 100,
      cellClass: "font-medium",
      valueFormatter: (p) => p.value || "-",

    },
    {
      headerName: t("assets.spec"),
      field: "spec",
      minWidth: 140,
      cellClass: "text-sm opacity-70",
      valueFormatter: (p) => p.value || "-",
      hide:true
    },
    {
      headerName: "分類",
      field: "category_name",
      width: 140,
      cellRenderer: (p: ICellRendererParams<AssetRow>) =>
        p.value
          ? <span className="badge badge-ghost badge-sm">{p.value}</span>
          : <span className="opacity-30">-</span>,
    },
    {
      headerName: t("assets.custodian"),
      field: "custodian_name",
      width: 120,
      valueFormatter: (p) => p.value || "-",
    },
    {
      headerName: t("assets.currentHolder"),
      field: "current_holder_name",
      width: 140,
      cellRenderer: (p: ICellRendererParams<AssetRow>) =>
        p.value
          ? <span className="badge badge-warning badge-sm">{p.value}</span>
          : <span className="opacity-30">-</span>,
    },
    {
      headerName: "狀態",
      field: "asset_status",
      width: 100,
      cellRenderer: (p: ICellRendererParams<AssetRow>) => {
        const st = ASSET_STATUS_CONFIG[p.value as string] || ASSET_STATUS_CONFIG.available;
        return <span className={`badge badge-sm ${st.badge}`}>{st.label}</span>;
      },
    },
    {
      headerName: "可租借",
      field: "is_rentable",
      width: 90,
      cellRenderer: (p: ICellRendererParams<AssetRow>) =>
        p.data?.is_rentable
          ? <span className="badge badge-success badge-sm">是</span>
          : <span className="badge badge-ghost badge-sm">否</span>,
    },
    {
      headerName: "關聯裝置",
      field: "device_udid",
      width: 160,
      cellRenderer: (p: ICellRendererParams<AssetRow>) => {
        const a = p.data!;
        return a.device_udid ? (
          <Link to={`/mdm/devices/${a.device_udid}`} className="link link-primary text-xs">
            {a.device_name || a.device_serial || a.device_udid.substring(0, 8)}
          </Link>
        ) : (
          <span className="badge badge-outline badge-sm">獨立資產</span>
        );
      },
    },
    {
      headerName: t("assets.location"),
      field: "location",
      minWidth: 120,
      cellClass: "text-sm opacity-70",
      valueFormatter: (p) => p.value || "-",
    },
    {
      headerName: t("common.actions"),
      colId: "actions",
      width: 100,
      sortable: false,
      filter: false,
      pinned: "right",
      cellRenderer: (p: ICellRendererParams<AssetRow>) => (
        <div className="flex gap-1 h-full items-center">
          <button onClick={() => setEditingAssetId(p.data!.id)} className="btn btn-ghost btn-xs"><Edit3 size={14} /></button>
          <button onClick={() => deleteAsset(p.data!.id)} className="btn btn-ghost btn-xs text-error"><Trash2 size={14} /></button>
        </div>
      ),
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [t, visibleIds, selectedIds]);

  // Editing inline
  if (editingAssetId) {
    const editingAsset = editingAssetId === "new" ? null : assets.find((a) => a.id === editingAssetId);
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">{t("nav.assets")}</h1>
          <button onClick={() => setEditingAssetId(null)} className="btn btn-ghost btn-sm gap-1">
            <X size={14} /> {t("common.cancel")}
          </button>
        </div>
        <div className="card bg-base-100 shadow p-6">
          <AssetForm
            assetId={editingAssetId === "new" ? undefined : editingAssetId}
            deviceUdid={editingAsset?.device_udid || undefined}
            onSaved={() => { setEditingAssetId(null); loadAssets(); }}
            onCancel={() => setEditingAssetId(null)}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[26px] font-bold">{t("nav.assets")}</h1>
          <span className="num text-[15px] text-base-content/55">{assets.length}</span>
          <span className="text-[13px] text-base-content/55">· {t("common.showing", { count: filtered.length })}</span>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <label className="input input-bordered h-9 flex items-center gap-2 w-60 bg-base-100">
            <Search size={15} className="opacity-50" />
            <input
              type="text"
              placeholder="財產編號、名稱、保管人…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="grow min-w-0"
            />
          </label>
          <div className="dropdown dropdown-end">
            <div tabIndex={0} role="button" className="btn btn-outline border-base-300 h-9 min-h-9 px-3 gap-1.5 font-normal bg-base-100">
              {importing ? <span className="loading loading-spinner loading-xs"></span> : <Upload size={14} />}
              {importing ? t("assets.importing") : t("assets.import")}
            </div>
            <ul tabIndex={0} className="dropdown-content menu bg-base-100 rounded-box z-20 w-52 p-2 shadow-lg border border-base-300">
              <li><button onClick={() => fileRef.current?.click()} disabled={importing}><Upload size={14} />{t("assets.import")} (.xlsx)</button></li>
              <li><button onClick={() => window.open("/api/assets-template", "_blank")}><FileDown size={14} />{t("assets.downloadTemplate")}</button></li>
            </ul>
          </div>
          <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={handleImport} />
          <button onClick={() => window.open("/api/assets-export", "_blank")} className="btn btn-outline border-base-300 h-9 min-h-9 px-3 gap-1.5 font-normal bg-base-100">
            <Download size={14} /> Excel
          </button>
          <button onClick={() => setEditingAssetId("new")} className="btn bg-neutral text-neutral-content border-0 h-9 min-h-9 px-3.5 gap-1.5">
            <Plus size={15} /> {t("assets.add")}
          </button>
        </div>
      </div>

      {/* 狀態標籤 + 篩選 */}
      <div className="flex flex-wrap gap-2 items-center text-[13px]">
        {STATUS_CHIPS.map((c) => {
          const active = c.match.length === 0 ? filterStatus === "" : c.match.includes(filterStatus);
          const n = c.match.length === 0 ? assets.length : assets.filter((a) => c.match.includes(a.asset_status)).length;
          return (
            <button
              key={c.label}
              onClick={() => setFilterStatus(c.match[0] ?? "")}
              className={`h-[30px] px-3 rounded-full flex items-center gap-[7px] border transition-colors ${
                active ? "bg-neutral text-neutral-content border-neutral" : "bg-base-100 border-base-300 text-base-content/75 hover:bg-base-200"
              }`}
            >
              <span className={`w-[7px] h-[7px] rounded-full ${active ? "bg-neutral-content" : c.dot}`} />
              {c.label}
              <span className="num text-xs opacity-70">{n}</span>
            </button>
          );
        })}
        <span className="w-px h-5 bg-base-300 mx-1" />
        <Filter size={14} className="opacity-40" />
        <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className="select select-bordered select-sm bg-base-100">
          <option value="">全部分類</option>
          {categoryOptions.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <select value={filterCustodian} onChange={(e) => setFilterCustodian(e.target.value)} className="select select-bordered select-sm bg-base-100">
          <option value="">全部保管人</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.display_name || u.username}</option>)}
        </select>
        <select value={filterLinked} onChange={(e) => setFilterLinked(e.target.value)} className="select select-bordered select-sm bg-base-100">
          <option value="">全部來源</option>
          <option value="mdm">MDM 裝置</option>
          <option value="standalone">獨立資產</option>
        </select>
        {hasFilters && (
          <button onClick={clearFilters} className="btn btn-ghost btn-sm gap-1">
            <X size={14} /> 清除篩選
          </button>
        )}
      </div>

      {/* Grid */}
      <div className="card bg-base-100 p-2 mb-20">
        <DataGrid<AssetRow>
          rowData={filtered}
          columnDefs={columnDefs}
          loading={loading}
          getRowId={(p) => p.data.id}
          onGridReady={onGridReady}
          onModelUpdated={onModelUpdated}
          overlayNoRowsTemplate={`<span class="opacity-50">${t("assets.noAsset")}</span>`}
        />
      </div>

      {/* 底部操作列：勾選後可直接跨模組操作 */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-neutral text-neutral-content rounded-2xl pl-[18px] pr-2.5 py-2.5 flex items-center gap-3.5 shadow-2xl whitespace-nowrap max-w-[96vw] overflow-x-auto">
          <div className="font-bold text-sm">已選 {selectedIds.size} 筆</div>
          <div className="w-px h-[26px] bg-neutral-content/25" />
          <div className="flex gap-0.5 text-[13px]">
            <button onClick={() => setShowBatchEdit(true)} className="h-9 px-[11px] rounded-[10px] flex items-center gap-1.5 hover:bg-base-100/10"><UserCog size={15} />移轉保管</button>
            <Link to="/rental/list" className="h-9 px-[11px] rounded-[10px] flex items-center gap-1.5 hover:bg-base-100/10"><Repeat size={15} />建立租借</Link>
            <Link to="/maintenance/list" className="h-9 px-[11px] rounded-[10px] flex items-center gap-1.5 hover:bg-base-100/10"><Wrench size={15} />送修</Link>
            <Link to="/disposal/list" className="h-9 px-[11px] rounded-[10px] flex items-center gap-1.5 hover:bg-base-100/10"><Trash2 size={15} />申請報廢</Link>
            <button onClick={() => setShowPrintLabels(true)} className="h-9 px-[11px] rounded-[10px] flex items-center gap-1.5 hover:bg-base-100/10"><Printer size={15} />列印標籤</button>
            <button onClick={() => window.open("/api/assets-export", "_blank")} className="h-9 px-[11px] rounded-[10px] flex items-center gap-1.5 hover:bg-base-100/10"><Download size={15} />匯出</button>
          </div>
          <button onClick={() => setShowBatchEdit(true)} className="h-9 px-4 bg-base-100 text-base-content rounded-[10px] flex items-center gap-1.5 text-[13px] font-medium"><Pencil size={14} />批量編輯</button>
          <button onClick={() => setSelectedIds(new Set())} className="w-8 h-8 flex items-center justify-center opacity-60 hover:opacity-100" aria-label="取消選取"><X size={16} /></button>
        </div>
      )}

      <PrintLabelsDialog
        open={showPrintLabels}
        count={selectedIds.size}
        onClose={() => setShowPrintLabels(false)}
        onPrint={printSelectedLabels}
      />

      <BatchEditAssetsDialog
        open={showBatchEdit}
        assetIds={Array.from(selectedIds)}
        onClose={() => setShowBatchEdit(false)}
        onDone={() => { setSelectedIds(new Set()); loadAssets(); }}
      />
    </div>
  );
}
