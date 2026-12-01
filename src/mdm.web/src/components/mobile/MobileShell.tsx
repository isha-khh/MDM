import { Link } from "react-router";
import { ChevronLeft } from "lucide-react";
import { useOnlineStatus } from "../../lib/offlineQueue";

export function ConnPill() {
  const online = useOnlineStatus();
  return (
    <span className={`text-xs px-2.5 py-1 rounded-full whitespace-nowrap flex items-center gap-1.5 ${online ? "bg-success/12 text-success" : "bg-warning/15 text-warning"}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${online ? "bg-success" : "bg-warning"}`} />
      {online ? "已連線" : "離線模式"}
    </span>
  );
}

interface MobileShellProps {
  title: string;
  subtitle?: string;
  backTo?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

// Shared chrome for the /m/* borrower self-service pages: no sidebar, a
// large title header (1c「機隊畫布」風格) with a back link and connectivity
// pill, a scrollable body, and an optional fixed-bottom action bar.
export function MobileShell({ title, subtitle, backTo, footer, children }: MobileShellProps) {
  return (
    <div className="min-h-screen bg-base-200 flex flex-col text-base-content">
      <div className="flex-none px-5 pt-6 pb-3 flex flex-col gap-1 sticky top-0 z-10 bg-base-200">
        <div className="flex items-center gap-2">
          {backTo && (
            <Link to={backTo} aria-label="返回" className="-ml-2 w-9 h-9 flex items-center justify-center rounded-full">
              <ChevronLeft size={22} />
            </Link>
          )}
          <h1 className={`${backTo ? "text-xl" : "text-[28px]"} font-bold flex-1`}>{title}</h1>
          <ConnPill />
        </div>
        {subtitle && (
          <div className="text-[12.5px] text-base-content/55" style={{ paddingLeft: backTo ? 36 : 0 }}>{subtitle}</div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 pb-6 pt-1 flex flex-col gap-4">
        {children}
      </div>

      {footer && (
        <div className="flex-none px-5 pt-3 pb-6 flex flex-col gap-2 bg-base-200">
          {footer}
        </div>
      )}
    </div>
  );
}
