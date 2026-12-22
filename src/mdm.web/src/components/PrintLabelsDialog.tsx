import { useEffect, useRef, useState } from "react";
import { Printer, TriangleAlert, X } from "lucide-react";
import { LABEL_COLS, LABELS_PER_PAGE, labelPageCount } from "../lib/printAssetLabels";
// 放紙示範影片（360×640、約 190KB、無聲）。經 Vite 打包會加上雜湊檔名，更新影片時瀏覽器不會用到舊快取。
import loadGuideUrl from "../assets/label-load-guide.mp4";

interface PrintLabelsDialogProps {
  open: boolean;
  count: number; // 要印幾張
  onClose: () => void;
  onPrint: (startCell: number) => void;
}

// 選「從標籤紙的第幾格開始印」：標籤紙已經用掉一部分時，從還沒用的那一格接著印。
// 格子順序與列印順序相同：左到右、上到下。
export function PrintLabelsDialog({ open, count, onClose, onPrint }: PrintLabelsDialogProps) {
  const [startCell, setStartCell] = useState(1);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (open) setStartCell(1);
  }, [open]);

  if (!open) return null;

  const pages = labelPageCount(count, startCell);
  // 第一頁實際會印幾張
  const firstPageCount = Math.min(count, LABELS_PER_PAGE - (startCell - 1));

  const toggleVideo = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play(); else v.pause();
  };

  return (
    <dialog className="modal modal-open">
      <div className="modal-box max-w-3xl">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-bold text-lg flex items-center gap-2">
            <Printer size={18} />
            列印財產標籤
          </h3>
          <button onClick={onClose} className="btn btn-ghost btn-sm btn-circle" aria-label="關閉"><X size={16} /></button>
        </div>

        {/* 放紙方向警示：放反會印錯位置，所以用醒目的警示色放在最上面 */}
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border-2 border-warning bg-warning text-black px-4 py-3 mb-4 shadow-md"
        >
          <TriangleAlert size={30} strokeWidth={2.5} className="shrink-0 mt-0.5 motion-safe:animate-pulse" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-lg font-extrabold leading-tight">放紙方向請注意！放反會印錯位置</div>
            <ol className="mt-2 space-y-1.5 text-[15px] leading-snug">
              <li className="flex gap-2">
                <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black text-xs font-bold text-warning">1</span>
                <span>站在紙匣前面，照右側影片的方式放紙。</span>
              </li>
              <li className="flex gap-2">
                <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black text-xs font-bold text-warning">2</span>
                <span>
                  <mark className="rounded bg-black px-1.5 py-0.5 font-bold text-warning">貼標籤的那一面朝下</mark>
                  （朝上看到的是背面）。
                </span>
              </li>
              <li className="flex gap-2">
                <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black text-xs font-bold text-warning">3</span>
                <span>
                  紙張<mark className="rounded bg-black px-1.5 py-0.5 font-bold text-warning">上緣（第 1 格那一排）朝向遠離你的那一端</mark>，下緣靠近自己。
                </span>
              </li>
            </ol>
            <div className="mt-2 text-xs font-medium text-black/80">翻面後從上面看，左右會和下方格子相反，這是正常的。</div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_13rem]">
          <div>
            <p className="text-sm text-base-content/60 mb-3">
              點選要從哪一格開始印（A4，3 欄 × 8 列）。標籤紙已經用掉的格子會跳過。
            </p>

            <div
              className="grid gap-1.5 mx-auto w-full max-w-[16rem] p-2 rounded-lg bg-base-200"
              style={{ gridTemplateColumns: `repeat(${LABEL_COLS}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: LABELS_PER_PAGE }, (_, i) => {
                const cell = i + 1;
                const used = cell < startCell;
                const willPrint = cell >= startCell && cell < startCell + firstPageCount;
                return (
                  <button
                    key={cell}
                    type="button"
                    onClick={() => setStartCell(cell)}
                    aria-label={`第 ${cell} 格${used ? "（跳過）" : willPrint ? "（會印）" : ""}`}
                    aria-pressed={cell === startCell}
                    className={`h-7 rounded text-xs num border transition-colors ${
                      used
                        ? "bg-base-300 text-base-content/35 border-base-300 line-through"
                        : willPrint
                          ? "bg-primary text-primary-content border-primary"
                          : "bg-base-100 text-base-content/40 border-dashed border-base-300"
                    } ${cell === startCell ? "ring-2 ring-offset-1 ring-primary" : ""}`}
                  >
                    {cell}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 text-sm text-base-content/70 text-center">
              共 <b className="text-base-content">{count}</b> 張，從第 <b className="text-base-content">{startCell}</b> 格開始，
              共 <b className="text-base-content">{pages}</b> 頁
              {pages > 1 && <span className="opacity-60">（第 2 頁起從第 1 格開始）</span>}
            </div>
          </div>

          {/* 放紙示範：靜音、自動循環播放；點一下可暫停／繼續 */}
          <figure className="mx-auto w-40 md:w-full">
            <video
              ref={videoRef}
              src={loadGuideUrl}
              autoPlay
              loop
              muted
              playsInline
              disablePictureInPicture
              preload="auto"
              onClick={toggleVideo}
              title="點一下暫停／繼續"
              aria-label="標籤紙放入印表機的示範影片"
              className="w-full aspect-[9/16] rounded-lg bg-base-300 object-cover cursor-pointer border border-base-300"
            />
            <figcaption className="mt-1 text-center text-xs text-base-content/60">放紙示範</figcaption>
          </figure>
        </div>

        <div className="modal-action">
          <button onClick={onClose} className="btn btn-ghost btn-sm">取消</button>
          <button onClick={() => onPrint(startCell)} className="btn btn-primary btn-sm gap-1">
            <Printer size={14} /> 列印
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop"><button type="button" onClick={onClose}>close</button></form>
    </dialog>
  );
}
