import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loadConfig } from '../../code/backend/src/foundation/config';
import { createVolcengineVoice } from '../../code/backend/src/modules/interviews/voice/volcengine';

test('ASR and TTS use the configured CONNECT proxy without sending provider credentials to it', async () => {
  const requests: { method?: string; target?: string; key?: string | string[] }[] = [];
  const proxy = createServer();
  proxy.on('connect', (request, socket) => {
    requests.push({
      method: request.method,
      target: request.url,
      key: request.headers['x-api-key'],
    });
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const address = proxy.address();
    assert.ok(address && typeof address !== 'string');
    const provider = createVolcengineVoice(
      loadConfig({
        VOICE_ENABLED: 'true',
        VOLC_ASR_API_KEY: 'synthetic-asr-key',
        VOLC_TTS_API_KEY: 'synthetic-tts-key',
        VOICE_PROXY_URL: `http://127.0.0.1:${address.port}`,
      }),
    );
    await assert.rejects(
      provider.recognize(
        () => {},
        () => {},
      ),
    );
    await assert.rejects(provider.speak('测试', new AbortController().signal, () => {}));
    assert.deepEqual(
      requests,
      Array.from({ length: 2 }, () => ({
        method: 'CONNECT',
        target: 'openspeech.bytedance.com:443',
        key: undefined,
      })),
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      proxy.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('voice proxy is optional and rejects unsupported protocols', () => {
  assert.equal(loadConfig({}).VOICE_PROXY_URL, undefined);
  assert.equal(loadConfig({ VOICE_PROXY_URL: '' }).VOICE_PROXY_URL, undefined);
  assert.throws(() => loadConfig({ VOICE_PROXY_URL: 'socks5://127.0.0.1:7897' }));
});
