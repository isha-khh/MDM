import { useState, useEffect } from "react";
import { useSearchParams } from "react-router";
import { useAuthStore } from "../stores/authStore";
import { useEventStore } from "../stores/eventStore";
import { useTranslation } from "react-i18next";
import { useDialog } from "../components/DialogProvider";
import { DevicePicker } from "../components/DevicePicker";
import { ProfilePicker } from "../components/ProfilePicker";
import { AppPicker } from "../components/AppPicker";
import { ResponseViewer } from "../components/ResponseViewer";
import {
  Lock, RotateCcw, Power, KeyRound, Trash2, Download, Building2, PackageMinus,
  FileDown, FileX, Info, AppWindow, FileText, Shield, Award, Package,
  CalendarClock, UserPlus, CheckCircle, Key, MapPin, MapPinOff, Navigation,
  Volume2, Bell, Eraser, Play, RefreshCcw, Search,
} from "lucide-react";
import type { ReactNode } from "react";

interface Command {
  id: string;
  label: string;
  icon: ReactNode;
  method: string;
  fields?: string[];
  danger?: boolean;
  category: string;
  /** If set, shows AppPicker and auto-fills the relevant field */
  appField?: "itunesStoreId" | "manifestUrl" | "identifier";
  appTypeFilter?: "vpp" | "enterprise";
}

const COMMANDS: Command[] = [
  { id: "lock", label: "Lock Device", icon: <Lock size={16} />, method: "lockDevice", fields: ["pin", "message"], category: "Device Control" },
  { id: "restart", label: "Restart", icon: <RotateCcw size={16} />, method: "restartDevice", category: "Device Control" },
  { id: "shutdown", label: "Shutdown", icon: <Power size={16} />, method: "shutdownDevice", category: "Device Control" },
  { id: "clearPasscode", label: "Clear Passcode", icon: <KeyRound size={16} />, method: "clearPasscode", category: "Device Control" },
  { id: "erase", label: "Erase Device", icon: <Trash2 size={16} />, method: "eraseDevice", fields: ["pin"], danger: true, category: "Device Control" },
  { id: "installApp", label: "Install App (VPP)", icon: <Download size={16} />, method: "installApp", fields: ["assignVppLicense"], appField: "itunesStoreId", appTypeFilter: "vpp", category: "App Management" },
  { id: "installEnterprise", label: "Install Enterprise App", icon: <Building2 size={16} />, method: "installEnterpriseApp", appField: "manifestUrl", appTypeFilter: "enterprise", category: "App Management" },
  { id: "updateApp", label: "Update App (VPP)", icon: <RefreshCcw size={16} />, method: "installApp", appField: "itunesStoreId", appTypeFilter: "vpp", category: "App Management" },
  { id: "updateEnterprise", label: "Update Enterprise App", icon: <RefreshCcw size={16} />, method: "installEnterpriseApp", appField: "manifestUrl", appTypeFilter: "enterprise", category: "App Management" },
  { id: "removeApp", label: "Remove App", icon: <PackageMinus size={16} />, method: "removeApp", appField: "identifier", category: "App Management" },
  { id: "installProfile", label: "Install Profile", icon: <FileDown size={16} />, method: "installProfile", fields: ["payload"], category: "Profile" },
  { id: "removeProfile", label: "Remove Profile", icon: <FileX size={16} />, method: "removeProfile", fields: ["identifier"], category: "Profile" },
  { id: "deviceInfo", label: "Device Info", icon: <Info size={16} />, method: "getDeviceInfo", category: "Information" },
  { id: "installedApps", label: "Installed Apps", icon: <AppWindow size={16} />, method: "getInstalledApps", category: "Information" },
  { id: "profileList", label: "Profile List", icon: <FileText size={16} />, method: "getProfileList", category: "Information" },
  { id: "securityInfo", label: "Security Info", icon: <Shield size={16} />, method: "getSecurityInfo", category: "Information" },
  { id: "certList", label: "Certificates", icon: <Award size={16} />, method: "getCertificateList", category: "Information" },
  { id: "osUpdates", label: "OS Updates", icon: <Package size={16} />, method: "getAvailableOSUpdates", category: "Information" },
  { id: "scheduleUpdate", label: "Schedule OS Update", icon: <CalendarClock size={16} />, method: "scheduleOSUpdate", fields: ["productKey", "productVersion", "installAction"], category: "OS Update" },
  { id: "setupAccount", label: "Setup Account", icon: <UserPlus size={16} />, method: "setupAccount", fields: ["fullName", "userName", "lockAccountInfo"], category: "Setup" },
  { id: "deviceConfigured", label: "Mark Configured", icon: <CheckCircle size={16} />, method: "deviceConfigured", category: "Setup" },
  { id: "activationBypass", label: "Activation Bypass", icon: <Key size={16} />, method: "getActivationLockBypass", category: "Setup" },
  { id: "enableLostMode", label: "Enable Lost Mode", icon: <MapPin size={16} />, method: "enableLostMode", fields: ["message", "phoneNumber", "footnote"], category: "Lost Mode" },
  { id: "disableLostMode", label: "Disable Lost Mode", icon: <MapPinOff size={16} />, method: "disableLostMode", category: "Lost Mode" },
  { id: "deviceLocation", label: "Get Location", icon: <Navigation size={16} />, method: "getDeviceLocation", category: "Lost Mode" },
  { id: "playSound", label: "Play Sound", icon: <Volume2 size={16} />, method: "playLostModeSound", category: "Lost Mode" },
  { id: "push", label: "Send Push", icon: <Bell size={16} />, method: "sendPush", category: "Push & Queue" },
  { id: "clearQueue", label: "Clear Queue", icon: <Eraser size={16} />, method: "clearCommandQueue", category: "Push & Queue" },
];

const categories = [...new Set(COMMANDS.map((c) => c.category))];

export function Commands() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const { clients } = useAuthStore();
  // trackCommand is a stable action reference (zustand actions never change
  // identity), so selecting it means this page never re-renders from this
  // store at all — a bare useEventStore() was instead subscribing to every
  // field, including `events`, which is appended to on every incoming MDM
  // event regardless of anything this page reads.
  const trackCommand = useEventStore((s) => s.trackCommand);
  const [searchParams] = useSearchParams();
  const [selectedUdids, setSelectedUdids] = useState<string[]>(() => {
    const param = searchParams.get("udids");
    return param ? param.split(",").filter(Boolean) : [];
  });
  const [selectedCmd, setSelectedCmd] = useState(COMMANDS[0]);
  const [fields, setFields] = useState<Record<string, string | boolean>>({});
  const [result, setResult] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [selectedAppId, setSelectedAppId] = useState("");

  useEffect(() => {
    setFields({});
    setResult(null);
    setSelectedProfileId("");
    setSelectedAppId("");
  }, [selectedCmd]);

  const handleExecute = async () => {
    if (!clients || selectedUdids.length === 0) {
      await dialog.alert(t("commands.enterUdid"));
      return;
    }
    if (selectedCmd.danger) { setShowConfirm(true); return; }
    await executeCommand();
  };

  const executeCommand = async () => {
    if (!clients) return;
    setShowConfirm(false);
    setLoading(true);
    setResult(null);
    try {
      const reqPayload: Record<string, unknown> = { udids: selectedUdids, ...fields };
      // Convert base64 string payload to raw bytes for InstallProfile
      if (typeof reqPayload.payload === "string" && reqPayload.payload) {
        const binary = atob(reqPayload.payload);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        reqPayload.payload = bytes;
      }
      // @ts-expect-error dynamic method call
      const resp = await clients.command[selectedCmd.method](reqPayload);

      // Track the command for status monitoring
      const cmdLabel = t(`commands.items.${selectedCmd.label}`);
      trackCommand(cmdLabel, selectedUdids, resp.commandUuid);

      setResult(JSON.stringify(resp, null, 2));
    } catch (err) {
      setResult(`Error: ${err instanceof Error ? err.message : "Unknown error"}`);
    } finally { setLoading(false); }
  };

  const trackedCommands = useEventStore((s) => s.trackedCommands);
  const clearCompleted = useEventStore((s) => s.clearCompletedCommands);
  const [cmdSearch, setCmdSearch] = useState("");
  const visibleCommands = COMMANDS.filter((c) =>
    !cmdSearch || t(`commands.items.${c.label}`).toLowerCase().includes(cmdSearch.toLowerCase()) || c.label.toLowerCase().includes(cmdSearch.toLowerCase()),
  );
  const visibleCategories = categories.filter((cat) => visibleCommands.some((c) => c.category === cat));

  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[250px_minmax(0,1fr)_320px] gap-5 items-start">
        {/* 1) 指令目錄 */}
        <div className="fleet-card p-4 flex flex-col gap-4 lg:sticky lg:top-2">
          <div className="text-lg font-bold px-1">{t("commands.title")}</div>
          <label className="input input-bordered h-9 flex items-center gap-2 bg-base-100">
            <Search size={14} className="opacity-50" />
            <input type="text" className="grow min-w-0" placeholder="搜尋指令…" value={cmdSearch} onChange={(e) => setCmdSearch(e.target.value)} />
          </label>
          <div className="overflow-y-auto max-h-[68vh] flex flex-col gap-3.5">
            {visibleCategories.map((cat) => (
              <div key={cat} className="flex flex-col gap-px">
                <div className="text-[11.5px] text-base-content/45 px-2.5 pb-1 tracking-wider">{t(`commands.categories.${cat}`)}</div>
                {visibleCommands.filter((c) => c.category === cat).map((cmd) => {
                  const active = selectedCmd.id === cmd.id;
                  return (
                    <button
                      key={cmd.id}
                      onClick={() => setSelectedCmd(cmd)}
                      className={`h-[31px] flex items-center gap-2.5 px-2.5 rounded-lg text-[13.5px] text-left transition-colors ${
                        active ? "bg-base-200 text-base-content font-medium" : cmd.danger ? "text-error hover:bg-base-200/60" : "text-base-content/70 hover:bg-base-200/60"
                      }`}
                    >
                      {cmd.icon}
                      <span className="truncate">{t(`commands.items.${cmd.label}`)}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {/* 2) 三步：選指令 → 選目標 → 填參數 */}
        <div className="flex flex-col gap-6 min-w-0">
          <div className="flex items-center gap-3.5">
            <div className={`w-12 h-12 rounded-[14px] flex items-center justify-center ${selectedCmd.danger ? "bg-error/12 text-error" : "bg-primary/12 text-primary"}`}>
              {selectedCmd.icon}
            </div>
            <div className="flex-1">
              <div className="text-[26px] font-bold flex items-center gap-2">
                {t(`commands.items.${selectedCmd.label}`)}
                {selectedCmd.danger && <span className="badge badge-error badge-sm">{t("commands.danger")}</span>}
              </div>
              <div className="text-[13.5px] text-base-content/55 mt-0.5">{t(`commands.categories.${selectedCmd.category}`)} · {selectedCmd.method}</div>
            </div>
          </div>

          <section className="flex flex-col gap-3">
            <div className="text-sm font-bold"><span className="num text-base-content/40 mr-2">01</span>{t("commands.targetDevices")}</div>
            <div className="fleet-card p-3">
              <DevicePicker selected={selectedUdids} onChange={setSelectedUdids} />
            </div>
          </section>

          <section className="flex flex-col gap-3">
            <div className="text-sm font-bold"><span className="num text-base-content/40 mr-2">02</span>參數</div>
            {!selectedCmd.appField && !(selectedCmd.fields && selectedCmd.fields.length) && (
              <div className="text-sm text-base-content/50">這個指令不需要額外參數。</div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {/* App picker for app-related commands */}
              {selectedCmd.appField && (
                <div className="md:col-span-2 flex flex-col gap-1.5">
                  <span className="text-[12.5px] text-base-content/55">選擇 App</span>
                  <AppPicker
                    appType={selectedCmd.appTypeFilter}
                    selectedId={selectedAppId}
                    onSelect={(app) => {
                      if (app) {
                        setSelectedAppId(app.id);
                        if (selectedCmd.appField === "itunesStoreId") {
                          setFields((f) => ({ ...f, itunesStoreId: app.itunes_store_id }));
                        } else if (selectedCmd.appField === "manifestUrl") {
                          setFields((f) => ({ ...f, manifestUrl: app.manifest_url }));
                        } else if (selectedCmd.appField === "identifier") {
                          setFields((f) => ({ ...f, identifier: app.bundle_id }));
                        }
                      } else {
                        setSelectedAppId("");
                      }
                    }}
                  />
                </div>
              )}

              {/* Other fields */}
              {selectedCmd.fields?.map((field) => {
                const wide = field === "payload" || field === "message";
                return (
                  <div key={field} className={`flex flex-col gap-1.5 ${wide ? "md:col-span-2" : ""}`}>
                    <span className="text-[12.5px] text-base-content/55">{t(`commands.fields.${field}`)}</span>
                    {field === "payload" ? (
                      <ProfilePicker
                        selectedId={selectedProfileId}
                        onSelect={(id, base64) => {
                          setSelectedProfileId(id);
                          setFields({ ...fields, payload: base64 });
                        }}
                      />
                    ) : field.includes("lock") || field === "assignVppLicense" ? (
                      <input
                        type="checkbox"
                        checked={(fields[field] as boolean) || false}
                        onChange={(e) => setFields({ ...fields, [field]: e.target.checked })}
                        className="toggle toggle-primary"
                      />
                    ) : field === "message" ? (
                      <textarea
                        value={(fields[field] as string) || ""}
                        onChange={(e) => setFields({ ...fields, [field]: e.target.value })}
                        className="textarea textarea-bordered min-h-[70px] bg-base-100"
                      />
                    ) : (
                      <input
                        type="text"
                        value={(fields[field] as string) || ""}
                        onChange={(e) => setFields({ ...fields, [field]: e.target.value })}
                        className="input input-bordered h-10 bg-base-100"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <div className="flex items-center gap-3.5 border-t border-base-300 pt-5">
            <div className="flex-1 text-[13px] text-base-content/55">
              會發送 <b className="text-base-content">{selectedCmd.method}</b> 給 <b className="num text-base-content">{selectedUdids.length}</b> 台裝置，可以在右側追蹤進度
            </div>
            <button
              onClick={handleExecute}
              disabled={loading}
              className={`h-[42px] px-5 rounded-[10px] flex items-center gap-2 text-sm font-medium text-white disabled:opacity-60 ${selectedCmd.danger ? "bg-error" : "bg-primary"}`}
            >
              {loading ? <span className="loading loading-spinner loading-sm"></span> : <Play size={15} />}
              {loading ? t("commands.executing") : t("commands.execute")}
            </button>
          </div>

          {result && (
            <div className="fleet-card p-5">
              <h3 className="font-bold text-sm mb-3">{t("commands.result")}</h3>
              <ResponseViewer rawPayload={result} commandType={selectedCmd.label} />
            </div>
          )}
        </div>

        {/* 3) 執行追蹤 */}
        <div className="fleet-card p-5 flex flex-col gap-4 lg:col-span-2 xl:col-span-1 xl:sticky xl:top-2">
          <div className="flex justify-between items-baseline">
            <div className="text-[15px] font-bold">執行追蹤</div>
            <button onClick={clearCompleted} className="text-[12.5px] text-base-content/50 hover:text-base-content">清除已完成</button>
          </div>
          {trackedCommands.length === 0 && <div className="text-sm text-base-content/45 py-2">還沒有執行紀錄。送出指令後會顯示在這裡。</div>}
          {trackedCommands.slice(0, 8).map((c) => {
            const n = Math.max(c.udids.length, 1);
            const cellCls = c.status === "acknowledged" ? "bg-success" : c.status === "error" ? "bg-error" : "bg-primary";
            const ok = c.status === "acknowledged" ? n : 0;
            const err = c.status === "error" ? n : 0;
            const wait = c.status === "sent" ? n : 0;
            return (
              <div key={c.id} className="border border-base-300 rounded-[14px] p-3.5 flex flex-col gap-2.5">
                <div className="flex justify-between items-center">
                  <span className="text-sm font-bold truncate">{c.label}</span>
                  <span className="num text-xs text-base-content/45">{c.sentAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                </div>
                <div className="flex gap-[3px]">
                  {Array.from({ length: Math.min(n, 24) }).map((_, i) => <div key={i} className={`flex-1 h-1.5 rounded-sm ${cellCls}`} />)}
                </div>
                <div className="flex gap-3.5 text-xs text-base-content/55">
                  <span className="flex items-center gap-1.5"><span className="w-[7px] h-[7px] rounded-full bg-success" />{ok} 完成</span>
                  <span className="flex items-center gap-1.5"><span className="w-[7px] h-[7px] rounded-full bg-primary" />{wait} 等待中</span>
                  <span className="flex items-center gap-1.5"><span className="w-[7px] h-[7px] rounded-full bg-error" />{err} 失敗</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <dialog className={`modal ${showConfirm ? "modal-open" : ""}`}>
        <div className="modal-box">
          <h3 className="font-bold text-lg text-error">{t("commands.dangerConfirm")}</h3>
          <p className="py-4">{t("commands.dangerMessage", { action: t(`commands.items.${selectedCmd.label}`) })}</p>
          <div className="modal-action">
            <button className="btn" onClick={() => setShowConfirm(false)}>{t("common.cancel")}</button>
            <button className="btn btn-error" onClick={executeCommand}>{t("common.confirm")}</button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button onClick={() => setShowConfirm(false)}>close</button>
        </form>
      </dialog>
    </>
  );
}
