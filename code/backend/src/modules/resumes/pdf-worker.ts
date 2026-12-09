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
    const result = await parser.getText();
    const text = result.text.trim();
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
