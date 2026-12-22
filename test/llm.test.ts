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
test('a short, clear day and time does not spend an LLM call', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return reply(form()); };
  for (const t of ['tomorrow evening', 'kal shaam ko bhej do', 'நாளை மாலை', 'परसों सुबह']) await understand(t, ctx, undefined, understandLlm);
  assert.equal(calls, 0);
  await understand('Not tomorrow, I am travelling. Day after is good, before 11', ctx, undefined, understandLlm);
  assert.equal(calls, 1);
});
test('out of quota on the first model: the second one answers', async () => {
  const asked: string[] = [];
  globalThis.fetch = async (_u, o) => { const m = JSON.parse(String(o!.body)).model; asked.push(m); return m.endsWith('120b') ? reply({}, 429, { 'retry-after': '1' }) : reply(form({ slot: 'morning' })); };
  assert.equal((await understand('please bring it whenever', ctx, undefined, understandLlm)).slot, 'morning');
  assert.deepEqual(asked, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  await new Promise((r) => setTimeout(r, 1050));
});
test('a short quota wait on every model is waited out once', async () => {
  let calls = 0;
  globalThis.fetch = async () => ++calls <= 2 ? reply({}, 429, { 'retry-after': '1' }) : reply(form({ slot: 'morning' }));
  assert.equal((await understand('please bring it whenever', ctx, undefined, understandLlm)).slot, 'morning');
  assert.equal(calls, 3);
});
test('a form that does not match the schema is never used', async () => {
  globalThis.fetch = async () => reply(form({ slot: 'midnight' }));
  assert.equal((await understand('please bring it whenever, or tomorrow evening if that suits you people', ctx, undefined, understandLlm)).slot, 'evening');
});
test('a date the rules can read beats the model: parso is never tomorrow', async () => {
  globalThis.fetch = async () => reply(form({ day: 'tomorrow', slot: 'evening' }));
  const { addDays, today } = await import('../src/time.ts');
  const u = await understand('arre kal ghar pe koi bhi nahi tha, parso shaam ko bhej do', ctx, undefined, understandLlm);
  assert.equal(u.day, addDays(today(), 2));
});
test('"I told you I did not order it" is a return, not a "no" to the return', async () => {
  globalThis.fetch = async () => reply(form({ intents: ['no', 'return_or_not_ordered'], day: 'none', slot: 'none' }));
  const u = await understand('I told you I did not order it at all', { ...ctx, expecting: 'confirm' }, undefined, understandLlm);
  assert.equal(u.rto, true); assert.equal(u.no, undefined);
});
test('Hindi in Roman letters is answered in Hinglish, even if the model says "hi"', async () => {
  globalThis.fetch = async () => reply(form({ language: 'hi' }));
  assert.equal((await understand('parso office se aane ke baad bhijwa dena', ctx, undefined, understandLlm)).lang, 'hinglish');
});
test('a politely worded opt-out works even without the model', async () => {
  for (const t of ['please take me off this list', 'I do not want these texts', 'remove my number please', 'mujhe message mat bhejo']) assert.equal((await understand(t, ctx, undefined, null)).stop, true, t);
  for (const t of ['I do not want this order', 'take it off my hands tomorrow evening', 'message me when you arrive tomorrow']) assert.notEqual((await understand(t, ctx, undefined, null)).stop, true, t);
});
// Last, because it leaves the client paused.
test('daily quota gone: the rules answer at once and Groq is not called again', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return reply({}, 429, { 'retry-after': '600' }); };
  const t0 = Date.now();
  for (let i = 0; i < 3; i++) assert.equal((await understand('please bring it whenever, or tomorrow evening if that suits you people', ctx, undefined, understandLlm)).slot, 'evening');
  assert.equal(calls, 2, 'once per model'); assert.ok(Date.now() - t0 < 500);
});
