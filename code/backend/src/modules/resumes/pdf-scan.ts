import { connect } from 'node:net';
import { ServiceError } from '../../foundation/errors';

export function createClamAvScanner(host: string, port: number, timeoutMs = 10000) {
  return (data: Buffer) =>
    new Promise<void>((resolve, reject) => {
      const socket = connect({ host, port });
      let response = '';
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => {
        finish(new ServiceError('dependency_unavailable', 503, '文件扫描服务不可用', true));
      }, timeoutMs);
      socket.setEncoding('utf8');
      socket.once('error', () =>
        finish(new ServiceError('dependency_unavailable', 503, '文件扫描服务不可用', true)),
      );
      socket.on('data', (chunk: string) => {
        response += chunk;
        if (!response.includes('\n') || response.length > 2048) return;
        response = response.trim();
        if (response.endsWith(' OK')) return finish();
        if (response.includes(' FOUND')) {
          return finish(new ServiceError('unsupported_input', 422, '文件未通过安全扫描，请勿上传'));
        }
        finish(new ServiceError('dependency_unavailable', 503, '文件扫描服务异常', true));
      });
      socket.once('connect', () => {
        socket.write('nINSTREAM\n', () => {
          let offset = 0;
          const send = () => {
            if (offset >= data.length) return socket.end(Buffer.alloc(4));
            const part = data.subarray(offset, offset + 65536);
            offset += part.length;
            const header = Buffer.alloc(4);
            header.writeUInt32BE(part.length);
            socket.write(Buffer.concat([header, part]), send);
          };
          send();
        });
      });
    });
}
