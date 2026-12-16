import { Worker } from 'node:worker_threads';
import { ServiceError } from '../../foundation/errors';

export interface PdfOptions {
  timeoutMs?: number;
  scan?: (data: Buffer) => Promise<void>;
}

export async function extractPdf(base64: string, options: PdfOptions = {}): Promise<string> {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))
    throw new ServiceError('unsupported_input', 400, '文件编码无效');
  const data = Buffer.from(base64, 'base64');
  if (data.length > 5 * 1024 * 1024)
    throw new ServiceError('unsupported_input', 413, 'PDF 请小于 5MB');
  if (data.subarray(0, 5).toString() !== '%PDF-')
    throw new ServiceError('unsupported_input', 400, '请选择有效的 PDF 文件');
  await options.scan?.(data);
  // Keep the native canvas library loaded for the process lifetime on Windows.
  // Unloading it with a short-lived worker can crash Node. Only the worker parses the file.
  if (process.platform === 'win32') await import('pdf-parse');
  const workerFile = import.meta.url.endsWith('.ts') ? './pdf-worker.ts' : './pdf-worker.js';
  const worker = new Worker(new URL(workerFile, import.meta.url), {
    workerData: { data },
    execArgv: import.meta.url.endsWith('.ts') ? ['--import', 'tsx'] : [],
    resourceLimits: {
      maxOldGenerationSizeMb: 256,
      maxYoungGenerationSizeMb: 32,
      stackSizeMb: 4,
    },
  });
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new ServiceError('provider_timeout', 504, 'PDF 解析超时，请精简后重试', true));
    }, options.timeoutMs ?? 15000);
    worker.once('message', (result: { text?: string; error?: { statusCode: number; message: string } }) => {
      clearTimeout(timer);
      void worker.terminate();
      if (result.error)
        reject(new ServiceError('unsupported_input', result.error.statusCode, result.error.message));
      else if (typeof result.text === 'string') resolve(result.text);
      else reject(new ServiceError('unsupported_input', 422, '无法读取 PDF'));
    });
    worker.once('error', () => {
      clearTimeout(timer);
      void worker.terminate();
      reject(new ServiceError('unsupported_input', 422, '无法读取 PDF，请检查文件是否损坏或加密'));
    });
    worker.once('exit', (code) => {
      if (code !== 0) {
        clearTimeout(timer);
        reject(new ServiceError('unsupported_input', 422, 'PDF 解析失败，请更换文件'));
      }
    });
  });
}
