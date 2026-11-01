// pdf.js 的薄封裝：worker 與資料檔都由本站同源提供（CSP：不用 eval、不連第三方）。
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export type PDFDocument = pdfjs.PDFDocumentProxy;
export type PDFPage = pdfjs.PDFPageProxy;
export type PDFViewport = pdfjs.PageViewport;

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** public/vendor/pdfjs/（由 scripts/copy-pdfjs.mjs 複製）。 */
const ASSETS = '/vendor/pdfjs/';

export const PASSWORD_NEEDED = 1;
export const PASSWORD_INCORRECT = 2;

export interface OpenOptions {
  url: string;
  /** 需要密碼時呼叫；回傳 null 表示放棄。 */
  askPassword(reason: number): Promise<string | null>;
  onProgress?(loaded: number, total: number): void;
}

export interface Opened {
  doc: PDFDocument;
  destroy(): Promise<void>;
}

/** 以 HTTP Range 串流開啟（大檔不會整個讀入記憶體）。PDF 內的 JavaScript 一律不執行。 */
export async function openDocument(o: OpenOptions): Promise<Opened> {
  const task = pdfjs.getDocument({
    url: o.url,
    rangeChunkSize: 1 << 18,
    disableAutoFetch: true,
    disableStream: false,
    enableScripting: false,
    isEvalSupported: false,
    cMapUrl: `${ASSETS}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    iccUrl: `${ASSETS}iccs/`,
    wasmUrl: `${ASSETS}wasm/`,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  task.onPassword = (update: (pw: string) => void, reason: number) => {
    void o.askPassword(reason).then((pw) => {
      if (pw === null) void task.destroy();
      else update(pw);
    });
  };
  if (o.onProgress) task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => o.onProgress?.(loaded, total);
  const doc = await task.promise;
  return { doc, destroy: () => task.destroy() };
}

export { pdfjs };

/** 把 pdf.js 的例外轉成使用者看得懂的訊息。 */
export function openErrorText(e: unknown): string {
  const err = e as { name?: string; status?: number; message?: string } | null;
  switch (err?.name) {
    case 'PasswordException':
      return '這份 PDF 需要密碼才能開啟';
    case 'InvalidPDFException':
      return '這不是有效的 PDF 檔案，或檔案已損毀';
    case 'MissingPDFException':
      return '找不到這個檔案';
    case 'ResponseException':
      return err.status === 401 || err.status === 403 ? '沒有權限讀取這個檔案' : err.status === 404 ? '找不到這個檔案' : `無法讀取檔案（HTTP ${err.status ?? '?'}）`;
    case 'AbortException':
      return '已取消';
  }
  return err?.message ? `無法開啟 PDF：${err.message.slice(0, 160)}` : '無法開啟 PDF';
}
