import { useEffect, useState } from "react";
import { Printer, X } from "lucide-react";
import { LABEL_COLS, LABELS_PER_PAGE, labelPageCount } from "../lib/printAssetLabels";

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

  useEffect(() => {
    if (open) setStartCell(1);
  }, [open]);

  if (!open) return null;

  const pages = labelPageCount(count, startCell);
  // 第一頁實際會印幾張
  const firstPageCount = Math.min(count, LABELS_PER_PAGE - (startCell - 1));

  return (
    <dialog className="modal modal-open">
      <div className="modal-box max-w-sm">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-bold text-lg flex items-center gap-2">
            <Printer size={18} />
            列印財產標籤
          </h3>
          <button onClick={onClose} className="btn btn-ghost btn-sm btn-circle" aria-label="關閉"><X size={16} /></button>
        </div>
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
