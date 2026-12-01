import { useState, useEffect, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useAuthStore } from "../stores/authStore";
import { useTranslation } from "react-i18next";
import { Lock, User, UserPlus, Building2, Eye, EyeOff } from "lucide-react";
import apiClient from "../lib/apiClient";

type Mode = "login" | "register";

export function Login() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [ssoEnabled, setSSOEnabled] = useState(false);
  const { login } = useAuthStore();
  const navigate = useNavigate();

  useEffect(() => {
    apiClient.get("/api/auth/sso/status").then(({ data }) => setSSOEnabled(!!data.enabled)).catch(() => {});
    // Handle SSO error redirected back from backend
    const params = new URLSearchParams(window.location.search);
    if (params.get("sso_error") === "inactive") {
      setError("帳號尚未啟用，請聯絡管理員");
    }
  }, []);

  const reset = () => {
    setUsername(""); setPassword(""); setDisplayName(""); setConfirmPassword("");
    setError(""); setSuccess("");
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(username, password);
      navigate("/dashboard");
    } catch (err) {
      const msg = (err as { response?: { data?: { code?: string; error?: string } } })?.response?.data;
      if (msg?.code === "inactive") {
        setError("帳號尚未啟用，請等待管理員審核");
      } else {
        setError(msg?.error || (err instanceof Error ? err.message : t("login.failed")));
      }
    } finally { setLoading(false); }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (password !== confirmPassword) { setError(t("setup.passwordMismatch")); return; }
    if (password.length < 6) { setError(t("setup.passwordTooShort")); return; }
    setLoading(true);
    try {
      await apiClient.post("/api/register", { username, password, display_name: displayName || username });
      setSuccess("註冊成功！請等待管理員啟用帳號後再登入。");
      reset();
      setTimeout(() => { setMode("login"); setSuccess(""); }, 3000);
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data;
      setError(msg?.error || "註冊失敗");
    } finally { setLoading(false); }
  };

  // 左側品牌面板的「機隊」小方格（純裝飾）
  const waffle = [
    ...Array(24).fill("#6d66f0"), ...Array(58).fill("#4fbf83"), ...Array(6).fill("#d9a03a"),
    ...Array(3).fill("#ef8b7f"), ...Array(13).fill("#3a3833"),
  ];
  const fieldCls = "h-12 rounded-xl bg-base-100 border border-base-300 px-3.5 flex items-center gap-2 text-[15px] focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/15";

  return (
    <div className="min-h-screen flex bg-base-200 text-base-content">
      {/* 品牌面板 */}
      <div className="hidden lg:flex w-[620px] flex-none bg-[#1a1917] text-[#efece6] px-16 py-14 flex-col">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-[11px] bg-[#6d66f0] text-white flex items-center justify-center num font-bold text-[19px]">M</div>
          <span className="text-base font-bold">{t("app.name")}</span>
        </div>
        <div className="flex-1" />
        <div className="grid gap-[5px] mb-12 max-w-[380px]" style={{ gridTemplateColumns: "repeat(18, 1fr)" }}>
          {waffle.map((c, i) => <div key={i} className="aspect-square rounded-[3px]" style={{ background: c }} />)}
        </div>
        <div className="text-[44px] font-bold leading-tight tracking-tight">每一台裝置，<br />都知道在哪裡、<br />在誰手上。</div>
        <div className="text-base text-[#9b968d] mt-[18px] leading-relaxed max-w-[420px]">財產、裝置管理 (MDM)、租借、維修、報廢，整合在同一個平台。</div>
      </div>

      {/* 表單 */}
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-[380px] flex flex-col gap-[22px]">
          <div>
            <div className="text-[30px] font-bold">{mode === "login" ? "登入" : "註冊"}</div>
            <div className="text-[15px] text-base-content/55 mt-1">{mode === "login" ? t("login.subtitle") : "建立新帳號，經管理員啟用後即可登入"}</div>
          </div>

          {error && <div role="alert" className="alert alert-error py-2"><span>{error}</span></div>}
          {success && <div role="alert" className="alert alert-success py-2"><span>{success}</span></div>}

          {mode === "login" ? (
            <form onSubmit={handleLogin} className="flex flex-col gap-[22px]">
              <div className="flex flex-col gap-3.5">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-medium">{t("login.username")}</span>
                  <span className={fieldCls}>
                    <input type="text" className="grow min-w-0 bg-transparent outline-none" value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" />
                  </span>
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-medium">{t("login.password")}</span>
                  <span className={fieldCls}>
                    <input type={showPw ? "text" : "password"} className="grow min-w-0 bg-transparent outline-none" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
                    <button type="button" onClick={() => setShowPw(!showPw)} className="text-base-content/50" aria-label="顯示密碼">{showPw ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                  </span>
                </label>
              </div>
              <button type="submit" disabled={loading} className="h-[50px] rounded-xl bg-neutral text-neutral-content text-[15px] font-medium flex items-center justify-center gap-2">
                {loading && <span className="loading loading-spinner loading-sm"></span>}
                {loading ? t("login.submitting") : t("login.submit")}
              </button>

              {ssoEnabled && (
                <>
                  <div className="flex items-center gap-3 text-[12.5px] text-base-content/40"><div className="flex-1 h-px bg-base-300" />或<div className="flex-1 h-px bg-base-300" /></div>
                  <a href="/api/auth/sso" className="h-[50px] rounded-xl border border-base-300 bg-base-100 flex items-center justify-center gap-2 text-[15px]">
                    <Building2 size={17} />使用組織帳號登入 (SSO)
                  </a>
                </>
              )}

              <div className="text-sm text-base-content/55 text-center">
                還沒有帳號？
                <button type="button" onClick={() => { setMode("register"); reset(); }} className="text-primary hover:underline inline-flex items-center gap-1"><UserPlus size={13} />申請帳號</button>
                ，經管理員啟用後即可登入
              </div>
            </form>
          ) : (
            <form onSubmit={handleRegister} className="flex flex-col gap-3.5">
              <label className={fieldCls}>
                <User size={16} className="opacity-50" />
                <input type="text" className="grow min-w-0 bg-transparent outline-none" placeholder="帳號" value={username} onChange={(e) => setUsername(e.target.value)} required />
              </label>
              <label className={fieldCls}>
                <User size={16} className="opacity-50" />
                <input type="text" className="grow min-w-0 bg-transparent outline-none" placeholder="顯示名稱（選填）" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
              </label>
              <label className={fieldCls}>
                <Lock size={16} className="opacity-50" />
                <input type="password" className="grow min-w-0 bg-transparent outline-none" placeholder="密碼（至少 6 字元）" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
              </label>
              <label className={fieldCls}>
                <Lock size={16} className="opacity-50" />
                <input type="password" className="grow min-w-0 bg-transparent outline-none" placeholder="確認密碼" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
              </label>
              <button type="submit" disabled={loading} className="h-[50px] rounded-xl bg-neutral text-neutral-content text-[15px] font-medium flex items-center justify-center gap-2">
                {loading && <span className="loading loading-spinner loading-sm"></span>}
                {loading ? "註冊中..." : "註冊"}
              </button>
              <div className="text-sm text-center">
                <button type="button" onClick={() => { setMode("login"); reset(); }} className="text-primary hover:underline">已有帳號？登入</button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
