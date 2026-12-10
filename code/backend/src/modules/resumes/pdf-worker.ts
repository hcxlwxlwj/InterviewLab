import { parentPort, workerData } from 'node:worker_threads';
import { PDFParse } from 'pdf-parse';

const port = parentPort;
if (!port) throw new Error('PDF parser worker requires a parent port');

let parser: PDFParse | undefined;
try {
  parser = new PDFParse({ data: new Uint8Array(workerData.data as Buffer) });
  const info = await parser.getInfo();
  if (info.total > 30) {
    port.postMessage({ error: { statusCode: 400, message: '简历请勿超过 30 页' } });
  } else {
    // PDF drawing order is not reading order: group by baseline, then read left to right.
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const document = await getDocument({ data: new Uint8Array(workerData.data as Buffer) }).promise;
    let text: string;
    try {
      const pages: string[] = [];
      for (let number = 1; number <= document.numPages; number++) {
        const page = await document.getPage(number);
        const content = await page.getTextContent();
        const items = content.items.filter((item): item is typeof item & {str:string;transform:number[];width:number;height:number} => 'str' in item && !!item.str.trim());
        items.sort((a,b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
        const rows: {y:number;items:typeof items}[] = [];
        for (const item of items) {
          const y = item.transform[5];
          const last = rows.at(-1);
          if (last && Math.abs(last.y-y) <= 3) last.items.push(item);
          else rows.push({y,items:[item]});
        }
        pages.push(rows.map(row => row.items.sort((a,b)=>a.transform[4]-b.transform[4]).map(item=>item.str).join(' ').replace(/[\uE000-\uF8FF]/g,'').trim()).join('\n'));
        page.cleanup();
      }
      text = pages.join('\n\n').trim();
    } finally { await document.destroy(); }
    if (!text) {
      port.postMessage({
        error: {
          statusCode: 422,
          message: '该 PDF 没有可提取文字，请上传文字版 PDF 或手动粘贴内容',
        },
      });
    } else if (text.length > 100000) {
      port.postMessage({ error: { statusCode: 400, message: '简历文字过长，请精简后上传' } });
    } else {
      port.postMessage({ text });
    }
  }
} catch {
  port.postMessage({
    error: {
      statusCode: 422,
      message: '无法读取 PDF，请检查文件是否损坏或加密，或改用文字版 PDF',
    },
  });
} finally {
  await parser?.destroy().catch(() => {});
  port.close();
}
