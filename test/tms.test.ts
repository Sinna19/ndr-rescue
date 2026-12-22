import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, Tms, TmsRejected, TmsUnavailable } from '../src/tms.ts';
import { addDays, today, weekday } from '../src/time.ts';
import { mockTms } from './mock-tms.ts';

process.env.LOG = 'off';
const free = () => new RateLimiter({ live: 1e9, background: 1e9 });
const client = (url: string, o = {}) => new Tms('k', { baseUrl: url, limiter: free(), baseDelayMs: 1, ...o });
const day = () => [1, 2].map((n) => addDays(today(), n)).find((d) => weekday(d) !== 0)!;
const mocks: { close: () => unknown }[] = [];
const mock = async (f = {}) => { const m = await mockTms(f); mocks.push(m); return m; };
after(() => Promise.all(mocks.map((m) => m.close())));

test('a write whose response is lost is retried with the same key and happens once', async () => {
  const m = await mock({ loseWrites: 1 }), n = m.add(), t = client(m.url, { attempts: 4 });
  setTimeout(() => { m.faults.loseWrites = 0; }, 3);
  await t.write(n.awb, 'reattempt', { date: day(), slot: 'evening' }, 'key-1').catch(() => t.write(n.awb, 'reattempt', { date: day(), slot: 'evening' }, 'key-1'));
  assert.equal(m.count(n.awb, 'REATTEMPT_SCHEDULED'), 1);
});
test('retries 500s, then gives up with TmsUnavailable', async () => {
  const m = await mock({ error500: 1 }), n = m.add();
  await assert.rejects(client(m.url, { attempts: 3 }).shipment(n.awb), TmsUnavailable);
  assert.equal(m.calls(), 3);
});
test('does not retry a 4xx', async () => {
  const m = await mock();
  await assert.rejects(client(m.url).shipment('NOPE'), TmsRejected);
  assert.equal(m.calls(), 1);
});
test('waits for Retry-After on 429', async () => {
  const m = await mock({ limit: 0 }), n = m.add(), t0 = Date.now();
  await client(m.url).shipment(n.awb);
  assert.ok(Date.now() - t0 >= 1000);
});
test('walks every page', async () => {
  const m = await mock(); for (let i = 0; i < 120; i++) m.add();
  const seen = new Set<string>(); for await (const n of client(m.url).openNdrs()) seen.add(n.awb);
  assert.equal(seen.size, 120);
});
test('limiter holds the window and keeps room for live traffic', async () => {
  const l = new RateLimiter({ live: 4, background: 2 }, 200), t0 = Date.now();
  await l.take('background'); await l.take('background');
  const late = l.take('background').then(() => Date.now() - t0);
  await l.take('live'); await l.take('live');
  assert.ok(Date.now() - t0 < 100, 'live calls go straight through');
  assert.ok((await late) >= 195, 'background waits for the window');
});
test('refuses to write without a key', async () => {
  const m = await mock();
  await assert.rejects(client(m.url).write('A', 'rto', {}, ''), /idempotency/);
});
