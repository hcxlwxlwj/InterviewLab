import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoAnalyzer } from '../../code/backend/src/modules/interviews/video/provider';
import {
  frameInputSchema,
  observationSchema,
} from '../../code/backend/src/modules/interviews/video/schemas';
import { validateVideoJpeg } from '../../code/backend/src/modules/interviews/video/service';
import { loadConfig } from '../../code/backend/src/foundation/config';

test('screenshot validation rejects missing consent, remote URLs, truncated and oversized images', () => {
  assert.equal(
    frameInputSchema.safeParse({ image_base64: 'https://example.test/photo.jpg', consent: false })
      .success,
    false,
  );
  for (const image of [
    Buffer.from('not a jpeg'),
    Buffer.alloc(200001),
    Buffer.from([255, 216, 255, 217]),
  ])
    assert.throws(() => validateVideoJpeg(image.toString('base64')));
  assert.equal(
    observationSchema.safeParse({
      quality: 'usable',
      head_direction: 'confident',
      framing: 'centered',
    }).success,
    false,
  );
});
test('vision requires explicit model configuration and normalizes unusable image observations', async () => {
  assert.equal(createVideoAnalyzer(loadConfig({ LLM_API_KEY: 'test' })).available, false);
  const analyzer = createVideoAnalyzer(
    loadConfig({ LLM_API_KEY: 'test', VISION_MODEL: 'image-test' }),
    async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, 'image-test');
      assert.equal(init?.redirect, 'error');
      assert.equal(body.messages[1].content[0].image_url.url, 'data:image/jpeg;base64,TEST');
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  quality: 'dark',
                  head_direction: 'down',
                  framing: 'off_center',
                }),
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    },
  );
  assert.deepEqual(await analyzer.analyze('TEST', new AbortController().signal), {
    quality: 'dark',
    head_direction: 'uncertain',
    framing: 'uncertain',
  });
});

test('vision can use an independent provider without changing the interview model', async () => {
  const config = loadConfig({
    LLM_BASE_URL: 'https://interview.example.test/v1',
    LLM_API_KEY: 'interview-test-key',
    LLM_MODEL: 'interview-test-model',
    VISION_BASE_URL: 'https://vision.example.test/v1',
    VISION_API_KEY: 'vision-test-key',
    VISION_MODEL: 'vision-test-model',
    VISION_TIMEOUT_MS: 12000,
  });
  const analyzer = createVideoAnalyzer(config, async (url, init) => {
    assert.equal(String(url), 'https://vision.example.test/v1/chat/completions');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer vision-test-key');
    assert.equal(JSON.parse(String(init?.body)).model, 'vision-test-model');
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              content: JSON.stringify({
                quality: 'usable',
                head_direction: 'toward_camera',
                framing: 'centered',
              }),
            },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
      { headers: { 'content-type': 'application/json' } },
    );
  });
  assert.equal(analyzer.available, true);
  assert.equal((await analyzer.analyze('TEST', new AbortController().signal)).quality, 'usable');
  assert.equal(config.LLM_MODEL, 'interview-test-model');
  assert.equal(config.LLM_BASE_URL, 'https://interview.example.test/v1');
});

test('a different vision endpoint requires its own key and rejects unsafe API URLs', async () => {
  let calls = 0;
  const analyzer = createVideoAnalyzer(
    loadConfig({
      LLM_API_KEY: 'interview-test-key',
      VISION_MODEL: 'vision-test-model',
      VISION_BASE_URL: 'https://vision.example.test/v1',
    }),
    async () => {
      calls++;
      throw new Error('must not send the shared key');
    },
  );
  assert.equal(analyzer.available, false);
  await assert.rejects(analyzer.analyze('TEST', new AbortController().signal), /请配置视觉模型/);
  assert.equal(calls, 0);
  assert.equal(
    createVideoAnalyzer(
      loadConfig({
        LLM_BASE_URL: 'https://same.example.test/v1',
        LLM_API_KEY: 'test',
        VISION_BASE_URL: 'https://same.example.test/v1/',
        VISION_MODEL: 'test',
      }),
    ).available,
    true,
  );
  for (const url of [
    'file:///tmp/model',
    'https://user:secret@example.test/v1',
    'https://example.test/v1?key=test',
  ])
    assert.throws(() => loadConfig({ VISION_BASE_URL: url }), /VISION_BASE_URL/);
});
