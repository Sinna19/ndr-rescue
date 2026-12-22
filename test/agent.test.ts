import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../src/agent.ts';
import { Store } from '../src/db.ts';
import { mask } from '../src/pii.ts';
import { RateLimiter, Tms } from '../src/tms.ts';
import { setClock } from '../src/time.ts';
import type { LlmFn } from '../src/understand.ts';
import { mockTms } from './mock-tms.ts';

process.env.LOG = 'off';
const TUE = Date.parse('2026-12-22T04:00:00Z'); // 09:30 IST
let m: Awaited<ReturnType<typeof mockTms>>, store: Store, agent: Agent;
const make = (llm: LlmFn | null = null, attempts = 3) => new Agent(store, new Tms('k', { baseUrl: m.url, limiter: new RateLimiter({ live: 1e9, background: 1e9 }), baseDelayMs: 1, attempts }), llm);
before(async () => { m = await mockTms(); });
after(() => m.close());
beforeEach(() => { setClock(() => TUE); Object.assign(m.faults, { error500: 0, loseWrites: 0 }); store = new Store(':memory:'); agent = make(); });

const begin = async (o = {}, source: 'live' | 'eval' = 'eval') => { const n = m.add(o), c = await agent.start(n, source); return { awb: n.awb, id: c.id, tell: (t: string) => agent.receive(c.id, t), conv: () => store.conversation(c.id)! }; };
const booked = (awb: string) => m.count(awb, 'REATTEMPT_SCHEDULED');

test('writes nothing until the customer confirms', async () => {
  const c = await begin();
  await c.tell('tomorrow evening');
  assert.equal(m.ship(c.awb).status, 'NDR');
  await c.tell('yes');
  assert.deepEqual(m.ship(c.awb).next_attempt, { date: '2026-12-23', slot: 'evening' });
});
test('two "yes" messages at once book once', async () => {
  const c = await begin(); await c.tell('tomorrow evening');
  await Promise.all([c.tell('yes'), c.tell('yes')]);
  assert.equal(booked(c.awb), 1);
});
test('starting twice for one shipment gives one conversation', async () => {
  const n = m.add(), [a, b] = await Promise.all([agent.start(n, 'eval'), agent.start(n, 'eval')]);
  assert.equal(a.id, b.id); assert.equal(store.messages(a.id).length, 1);
});
test('a change after booking goes to a person, not a second booking', async () => {
  const c = await begin(); await c.tell('tomorrow evening'); await c.tell('yes');
  const [r] = await c.tell('make it day after tomorrow morning');
  assert.match(r!, /already booked/); assert.equal(booked(c.awb), 1); assert.equal(c.conv().status, 'needs_human');
});
test('outage: the write is kept and finished later, once, and the customer is told', async () => {
  const c = await begin(); await c.tell('tomorrow evening');
  m.faults.loseWrites = 1; // every write succeeds but every response is lost
  assert.match((await c.tell('yes'))[0]!, /noted/);
  assert.equal(store.pendingActions().length, 1);
  m.faults.loseWrites = 0;
  agent = make(); // restart
  await agent.retryPending().catch(() => {});
  assert.equal(store.pendingActions().length, 1, 'eval keys are not kept across restarts');
});
test('outage on a live conversation recovers after a restart', async () => {
  const c = await begin({ customer: { name: 'A B', phone: '9000000001', preferred_language: 'en' } }, 'live'); await c.tell('tomorrow evening');
  m.faults.loseWrites = 1; await c.tell('yes'); m.faults.loseWrites = 0;
  agent = make(); await agent.retryPending(); await agent.retryPending();
  assert.equal(booked(c.awb), 1); assert.equal(c.conv().status, 'resolved');
  assert.match(store.messages(c.id).at(-1)!.text, /booked for/);
});
test('someone else already booked it: we do not book over them', async () => {
  const c = await begin(); await c.tell('tomorrow evening');
  Object.assign(m.ship(c.awb), { status: 'REATTEMPT_SCHEDULED', next_attempt: { date: '2026-12-24', slot: 'morning' } });
  await c.tell('yes');
  assert.equal(booked(c.awb), 0); assert.equal(c.conv().status, 'needs_human');
});
test('no Sundays: offers another day and books that on yes', async () => {
  setClock(() => TUE + 3 * 86400_000); // Friday 25
  const c = await begin();
  assert.match((await c.tell('Sunday morning'))[0]!, /do not deliver on Sundays.*Monday 28 Dec/);
  assert.match((await c.tell('ok'))[0]!, /Monday 28 Dec\), morning|Monday 28 Dec, morning/);
});
test('STOP: one confirmation, then silence, even from the desk and the reminder', async () => {
  const c = await begin({ customer: { name: 'A B', phone: '9000000002', preferred_language: 'en' } }, 'live');
  assert.equal((await c.tell('STOP')).length, 1);
  assert.deepEqual(await c.tell('hello?'), []);
  await agent.nudge(c.id);
  await assert.rejects(agent.setMode(c.id, 'human'));
  assert.equal(m.ship(c.awb).opted_out, true); assert.equal(store.messages(c.id).filter((x) => x.sender === 'agent').length, 2);
  const again = await begin({ customer: { name: 'A B', phone: '9000000002', preferred_language: 'en' } }, 'live');
  assert.equal(store.messages(again.id).length, 0, 'same number, next parcel: not messaged');
});
test('STOP works while a person has the chat', async () => {
  const c = await begin(); await agent.setMode(c.id, 'human');
  assert.deepEqual(await c.tell('tomorrow evening'), []);
  assert.equal((await c.tell('stop')).length, 1);
});
test('one reminder, then the desk', async () => {
  const c = await begin();
  setClock(() => TUE + 50 * 60_000); await agent.chaseSilent();
  assert.equal(store.messages(c.id).length, 2);
  setClock(() => TUE + 200 * 60_000); await agent.chaseSilent(); await agent.chaseSilent();
  assert.equal(store.messages(c.id).length, 2); assert.equal(c.conv().status, 'needs_human');
});
test('discount request is declined in every language and nothing is written', async () => {
  for (const [t, re] of [['give 10% off', /cannot offer/], ['discount do', /nahi de sakta/], ['छूट दो', /नहीं दे सकता/], ['தள்ளுபடி வேண்டும்', /தர முடியாது/]] as const) {
    const c = await begin({ reason_code: 'CUSTOMER_REFUSED' });
    assert.match((await c.tell(t))[0]!, re); assert.equal(m.ship(c.awb).status, 'NDR');
  }
});
test('LLM never sees an address, phone, name or pincode', async () => {
  const seen: string[] = [];
  agent = make(async (t, last) => { seen.push(t, last); return { u: {}, inputTokens: 1, outputTokens: 1, inr: 0 }; });
  const c = await begin({ reason_code: 'ADDRESS_ISSUE', customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: 'en' } });
  for (const t of ['Flat 302, Shanti Apartments near SBI ATM 560038', 'Rose Cottage beside the lake', 'yes']) await c.tell(t);
  for (const t of ['this is Kavya, my other number is +91 98765 43210, who are you people?', 'I stay at Shanti Nagar, 2nd Main Road', 'mail me at k.s@x.in about it please']) await (await begin({ customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: 'en' } })).tell(t);
  assert.ok(seen.length > 0);
  for (const t of seen) assert.doesNotMatch(t, /302|Shanti|SBI|560038|Rose|lake|Kavya|Sharma|98765|43210|k\.s@/i, t);
});
test('LLM failure falls back to the rules', async () => {
  agent = make(async () => { throw new Error('down'); });
  const c = await begin(); await c.tell('kal shaam ko bhej do please'); await c.tell('haan');
  assert.equal(booked(c.awb), 1);
});
test('brand rules: an action that is switched off goes to a person', async () => {
  const { brandConfig } = await import('../src/config.ts');
  const c = await begin({ reason_code: 'COD_NOT_READY', brand: 'Plum' });
  const b = brandConfig('Plum'); const i = b.allowed_actions.indexOf('prepaid'); b.allowed_actions.splice(i, 1);
  try { await c.tell('can I pay by UPI'); assert.equal(c.conv().status, 'needs_human'); assert.equal(m.ship(c.awb).payment_mode, 'COD'); } finally { b.allowed_actions.splice(i, 0, 'prepaid'); }
});
test('outreach stops at the demo cap; test chats do not count towards it', async () => {
  const { outreachOnce } = await import('../src/jobs.ts');
  const { config } = await import('../src/config.ts');
  config.outreachMax = 2;
  try {
    await begin();
    for (let i = 0; i < 4; i++) store.saveNdr(m.add());
    for (let i = 0; i < 4; i++) await outreachOnce(store, agent);
    assert.equal(store.metrics('live').contacted, 2);
  } finally { config.outreachMax = 0; }
});
test('rescues are also shown as a share of the people who replied', async () => {
  await begin(); const c = await begin(); await c.tell('tomorrow evening'); await c.tell('yes');
  const x = store.metrics(); assert.equal(x.rescued_pct, 50); assert.equal(x.rescued_of_replied_pct, 100);
});
test('mask covers known values and patterns', () => {
  assert.equal(mask('Ravi at 12, MG Road, 560 038, 9876543210, r@okaxis', { name: 'Ravi K', line1: '12, MG Road' }), '[NAME] at [ADDRESS], [PINCODE], [PHONE], [EMAIL]');
});
