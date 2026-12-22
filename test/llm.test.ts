import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { understandLlm } from '../src/llm.ts';
import { understand } from '../src/understand.ts';

process.env.LOG = 'off';
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const reply = (body: unknown, status = 200, headers = {}) => Response.json(body, { status, headers });
const form = (f = {}) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ language: 'hinglish', intents: ['wants_delivery'], day: 'tomorrow', slot: 'evening', ...f }) } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });
const ctx = { expecting: null, lastAgent: 'Which day?', known: {} };

test('asks Groq for strict JSON and reads the form', async () => {
  let sent: any;
  globalThis.fetch = async (_u, o) => { sent = JSON.parse(String(o!.body)); return reply(form()); };
  const r = await understandLlm('kal shaam', 'Which day?');
  assert.equal(sent.model, 'openai/gpt-oss-120b');
  const s = sent.response_format.json_schema;
  assert.equal(s.strict, true); assert.equal(s.schema.additionalProperties, false);
  assert.deepEqual([...s.schema.required].sort(), ['day', 'intents', 'language', 'slot']);
  assert.equal(r.u.slot, 'evening'); assert.equal(r.u.wantsIt, true);
  assert.ok(r.inr > 0 && r.inr < 0.1);
});
test('out of quota: uses the rules at once and stops calling until Groq says so', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return reply({ error: {} }, 429, { 'retry-after': '1' }); };
  const t0 = Date.now();
  for (let i = 0; i < 3; i++) assert.equal((await understand('please bring it tomorrow evening', ctx, undefined, understandLlm)).slot, 'evening');
  assert.equal(calls, 1); assert.ok(Date.now() - t0 < 500);
  await new Promise((r) => setTimeout(r, 1050));
  globalThis.fetch = async () => { calls++; return reply(form()); };
  await understand('please bring it tomorrow evening', ctx, undefined, understandLlm);
  assert.equal(calls, 2);
});
test('a form that does not match the schema is never used', async () => {
  globalThis.fetch = async () => reply(form({ slot: 'midnight' }));
  assert.equal((await understand('please bring it tomorrow evening', ctx, undefined, understandLlm)).slot, 'evening');
});
