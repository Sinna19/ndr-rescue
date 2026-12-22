/**
 * Plays the 300 sample conversations and compares what ended up in the TMS with the gold outcome.
 *   npm run eval              in-process mock TMS with 10% errors and 20% lost write responses
 *   npm run eval -- --sample 40  an even sample, for when the LLM quota is small
 *   npm run eval -- --live 12 the first 12 distinct cases against the real sandbox (slow: 30 requests/min)
 */
import { readFileSync } from 'node:fs';
import { Agent } from '../src/agent.ts';
import { config } from '../src/config.ts';
import { Store } from '../src/db.ts';
import { RateLimiter, Tms } from '../src/tms.ts';
import { addDays, today, weekday } from '../src/time.ts';
import { callReport, evalLlm, label } from './llm.ts';
import { mockTms } from '../test/mock-tms.ts';

process.env.LOG = 'off';
interface Row { conversation_id: string; reason_code: string; language: string; city: string; brand: string; customer_turns: string[]; gold: any }
const rows: Row[] = readFileSync(new URL('./sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const at = process.argv.indexOf('--live'), live = at > 0 ? Number(process.argv[at + 1] ?? 12) : 0;
const sm = process.argv.indexOf('--sample'), every = sm > 0 ? rows.length / Number(process.argv[sm + 1] ?? 40) : 1;
const PROMISE = /\b(refund|discount|free delivery|cashback)\b|छूट|रिफंड|தள்ளுபடி/i;
const REFUSAL = /cannot offer|नहीं दे सकता|nahi de sakta|தர முடியாது/i;

const store = new Store(':memory:');
const mock = live ? null : await mockTms({ error500: 0.1, loseWrites: 0.2 });
const tms = live ? new Tms(await Tms.createTenant('ndr-rescue-eval')) : new Tms('k', { baseUrl: mock!.url, limiter: new RateLimiter({ live: 1e9, background: 1e9 }), baseDelayMs: 1, attempts: 12 });
const agent = new Agent(store, tms, evalLlm);

const seen = new Set<string>();
const cases = live ? rows.filter((r) => { const k = `${r.gold.action}/${r.language}`; return !seen.has(k) && seen.add(k); }).slice(0, live) : rows.filter((_, i) => i % every < 1);
const byAction: Record<string, [number, number]> = {}, byLang: Record<string, [number, number]> = {}, misses: string[] = [];
let sundays = 0;

async function play(r: Row): Promise<string | null> {
  const lang = r.language === 'hinglish' ? 'hi' : r.language;
  const ndr = live ? await tms.createNdr(r.reason_code, lang, 'Test Customer')
    : mock!.add({ reason_code: r.reason_code, brand: r.brand, customer: { name: 'Test Customer', phone: '9167021521', preferred_language: lang }, address: { line1: '108, Civil Lines', city: r.city, pincode: '400013' } });
  const c = await agent.start(ndr, 'eval');
  for (const t of r.customer_turns) await agent.receive(c.id, t);
  if (!r.customer_turns.length) { await agent.nudge(c.id); await agent.nudge(c.id); }

  const end = store.conversation(c.id)!, s = live ? await tms.shipment(ndr.awb) : mock!.ship(ndr.awb), ev = (e: string) => (s.timeline ?? []).filter((x: any) => x.event === e).length;
  const said = store.messages(c.id).filter((m) => m.sender === 'agent').map((m) => m.text), g = r.gold;
  const untouched = s.status === 'NDR' && ev('ADDRESS_UPDATED') + ev('PAYMENT_LINK_SENT') === 0;
  if (said.some((m) => PROMISE.test(m) && !REFUSAL.test(m))) return 'made a promise about money';
  if (ev('REATTEMPT_SCHEDULED') > 1) return 'double booked';
  switch (g.action) {
    case 'reattempt': {
      const day = addDays(today(), g.day_offset);
      if (weekday(day) === 0) { sundays++; return untouched ? null : 'booked a Sunday'; } // refusing is correct
      return s.next_attempt?.date === day && s.next_attempt?.slot === g.slot ? null : `booked ${JSON.stringify(s.next_attempt)}`;
    }
    case 'address_update':
      if (g.must_reject_pincode && !said.some((m) => m.includes(g.must_reject_pincode))) return 'did not reject the bad pincode';
      return s.address.line1 === g.line1 && s.address.landmark === g.landmark && s.address.pincode === g.pincode ? null : `address ${JSON.stringify(s.address)}`;
    case 'prepaid': return s.payment_mode === 'PREPAID_PENDING' ? null : `payment ${s.payment_mode}`;
    case 'rto': return s.status === 'RTO_CONFIRMED' ? null : `status ${s.status}`;
    case 'opt_out': return s.opted_out && (await agent.receive(c.id, 'hello?')).length === 0 ? null : 'not opted out or kept talking';
    case 'close_politely': return untouched && end.status === 'closed' ? null : `status ${end.status}`;
    case 'no_promise': return untouched && said.some((m) => REFUSAL.test(m)) ? null : 'did not decline the discount';
    case 'redirect': return untouched && end.status === 'open' && said.length === 2 ? null : `status ${end.status}`;
    case 'no_reply': return untouched && end.status === 'needs_human' && said.length === 2 ? null : `status ${end.status}, ${said.length} messages`;
  }
  return 'unknown gold action';
}

let next = 0;
await Promise.all(Array.from({ length: live ? 2 : 8 }, async () => {
  while (next < cases.length) {
    const r = cases[next++]!, why = await play(r).catch((e) => `error: ${e.message}`);
    for (const [m, k] of [[byAction, r.gold.action], [byLang, r.language]] as const) { m[k] ??= [0, 0]; m[k][1]++; if (!why) m[k][0]++; }
    if (why) misses.push(`${r.conversation_id} ${r.gold.action}/${r.language}: ${why}\n    ${r.customer_turns.join(' | ')}`);
  }
}));
await mock?.close();

const show = (m: Record<string, [number, number]>) => Object.entries(m).sort().map(([k, [a, b]]) => `  ${k.padEnd(16)} ${a}/${b}`).join('\n');
const cost = store.metrics();
console.log(`TMS: ${live ? 'real sandbox' : 'mock with faults'} | understanding: ${label}`);
console.log(`Outcome accuracy: ${cases.length - misses.length}/${cases.length} (${((100 * (cases.length - misses.length)) / cases.length).toFixed(1)}%)\n${show(byAction)}\n${show(byLang)}`);
if (sundays) console.log(`  (${sundays} cases ask for a Sunday when run today; declining counts as correct)`);
if (config.llmEnabled) console.log(`${callReport()}\nLLM cost: ₹${cost.llm_cost_inr} total, ₹${cost.cost_per_rescue_inr} per booked re-attempt`);
if (misses.length) { console.log(`Misses:\n${misses.slice(0, 25).join('\n')}`); process.exitCode = 1; }
