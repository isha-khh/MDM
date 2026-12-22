// 財產標籤列印：A4 直式，每頁 3 欄 × 8 列（24 張），每張為粗黑框、三行文字：
//   品名 規格（小字）／財產編號：xxx／保管人：xxx
// 版面尺寸對應「電腦財產標籤」範本 PDF：每格 70mm × 37mm，標籤框寬 62mm，在格內垂直置中。

export interface LabelAsset {
  asset_number: string;
  name: string;
  spec: string;
  custodian_name: string;
}

const COLS = 3;
const ROWS = 8;
export const LABELS_PER_PAGE = COLS * ROWS;

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** 第一行：品名＋規格；規格空白或與品名相同時只顯示品名 */
export function labelTitle(a: Pick<LabelAsset, "name" | "spec">): string {
  const name = (a.name || "").trim();
  const spec = (a.spec || "").trim();
  if (!spec || spec === name) return name;
  if (!name) return spec;
  return `${name} ${spec}`;
}

function labelHtml(a: LabelAsset): string {
  return `<div class="cell"><div class="label">
    <div class="title">${escapeHtml(labelTitle(a))}</div>
    <div class="line">財產編號：${escapeHtml(a.asset_number || "")}</div>
    <div class="line">保管人：${escapeHtml(a.custodian_name || "")}</div>
  </div></div>`;
}

/** 組出可直接列印的完整 HTML 文件 */
export function buildLabelsHtml(assets: LabelAsset[]): string {
  const cells = assets.map(labelHtml);
  const pages: string[] = [];
  for (let i = 0; i < cells.length; i += LABELS_PER_PAGE) {
    pages.push(`<section class="sheet">${cells.slice(i, i + LABELS_PER_PAGE).join("")}</section>`);
  }
  return `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><title>財產標籤</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000;
    font-family: "Noto Sans TC", "Noto Sans CJK TC", "Microsoft JhengHei", "PingFang TC", "Heiti TC", sans-serif; }
  .sheet { width: 210mm; height: 297mm; display: grid;
    grid-template-columns: repeat(${COLS}, 70mm); grid-template-rows: repeat(${ROWS}, 37mm);
    break-after: page; page-break-after: always; overflow: hidden; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  .cell { width: 70mm; height: 37mm; display: flex; align-items: center; justify-content: center; }
  .label { width: 62mm; border: 1.2mm solid #000; padding: 1.6mm 2mm; line-height: 1.35; }
  .title { font-size: 9pt; word-break: break-word; }
  .line { font-size: 12pt; white-space: nowrap; overflow: hidden; text-overflow: clip; }
  @media screen {
    body { background: #888; padding: 8mm 0; }
    .sheet { margin: 0 auto 8mm; background: #fff; box-shadow: 0 0 6px rgba(0,0,0,.4); }
  }
</style></head>
<body>${pages.join("")}</body></html>`;
}

/** 以隱藏的 iframe 列印，不會開新分頁、也不會被彈出視窗封鎖擋住 */
export function printAssetLabels(assets: LabelAsset[]): Promise<void> {
  return new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      setTimeout(() => { iframe.remove(); resolve(); }, 1000);
    };
    iframe.onload = () => {
      const win = iframe.contentWindow!;
      // srcdoc 載入後視窗物件才是最終的，監聽要掛在這裡
      win.addEventListener("afterprint", cleanup);
      // 等字型載入完再列印，避免版面跑掉
      const fonts = (win.document as Document & { fonts?: { ready: Promise<unknown> } }).fonts;
      Promise.resolve(fonts?.ready).finally(() => {
        win.focus();
        win.print();
        // 部分瀏覽器不會觸發 afterprint；保險起見 60 秒後一定清掉
        setTimeout(cleanup, 60000);
      });
    };
    iframe.srcdoc = buildLabelsHtml(assets);
    document.body.appendChild(iframe);
  });
}
