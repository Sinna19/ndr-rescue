import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { Agent } from './agent.ts';
import { config } from './config.ts';
import { Store, type Conversation } from './db.ts';
import { startJobs } from './jobs.ts';
import { last4, log } from './pii.ts';
import { Tms, TmsRejected, TmsUnavailable, type Ndr } from './tms.ts';
import { today, addDays } from './time.ts';

class Http extends Error { status: number; constructor(status: number, m: string) { super(m); this.status = status; } }

const store = new Store(config.dbPath);
let key = config.tmsKey || store.get('sandbox_key');
if (!key) { key = await Tms.createTenant('ndr-rescue'); store.set('sandbox_key', key); }
const tms = new Tms(key);
const agent = new Agent(store, tms);

const page = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const pages = { console: page('console.html'), chat: page('chat.html') };
const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];

async function readBody(req: IncomingMessage): Promise<any> {
  let raw = '';
  for await (const c of req) { raw += c; if (raw.length > 50_000) throw new Http(413, 'message too long'); }
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new Http(400, 'body must be JSON'); }
}
const need = <T>(v: T | null | undefined, m = 'not found'): T => { if (v == null) throw new Http(404, m); return v; };
const text = (b: any): string => { if (typeof b?.text !== 'string' || !b.text.trim()) throw new Http(400, 'text is required'); return b.text.slice(0, 2000); };

function deskAllowed(req: IncomingMessage) {
  if (!config.consolePassword) return true;
  const given = Buffer.from(Buffer.from((req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString().split(':').slice(1).join(':'));
  const want = Buffer.from(config.consolePassword);
  return given.length === want.length && timingSafeEqual(given, want);
}

const row = (c: Conversation) => ({
  id: c.id, awb: c.awb, source: c.source, brand: c.ndr.brand, reason: c.ndr.reason_code, name: c.ndr.customer.name, phone: last4(c.ndr.customer.phone),
  city: c.ndr.address.city, amount: c.ndr.cod_amount, lang: c.lang, status: c.status, mode: c.mode, outcome: c.outcome, note: c.note,
  created_at: c.created_at, last_at: Math.max(c.last_agent_at ?? 0, c.last_customer_at ?? 0), resolved_at: c.resolved_at,
});

async function evalStart(b: any) {
  if (!b.awb || !b.tms_api_key) throw new Http(400, 'awb and tms_api_key are required');
  const own = new Tms(String(b.tms_api_key));
  const ndr = need(await own.ndrFor(String(b.awb)), 'no NDR for that AWB with this key');
  const c = await agent.start(ndr, 'eval', own);
  return { conversation_id: c.id, messages: store.messages(c.id).filter((m) => m.sender === 'agent').map((m) => ({ text: m.text })) };
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  const url = new URL(req.url!, 'http://x'), p = url.pathname.split('/').filter(Boolean), m = req.method, q = (k: string) => url.searchParams.get(k) || undefined;
  const html = (s: string) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(s); };

  if (url.pathname === '/healthz') return { ok: true, llm: config.llmEnabled ? config.llmModels.join(' + ') : 'rules only' };
  if (p[0] === 'chat' && p[1] && m === 'GET') return html(pages.chat);

  // Customer chat. The random token is the only thing that identifies the customer.
  if (p[0] === 'api' && p[1] === 'chat' && p[2]) {
    const c = need(store.byToken(p[2]));
    if (m === 'POST') { await agent.receive(c.id, text(await readBody(req))); return { ok: true }; }
    return { brand: c.ndr.brand, awb: c.awb, opted_out: c.status === 'opted_out', messages: store.messages(c.id).map(({ at, sender, text }) => ({ at, sender, text })) };
  }

  // Hooks for the automated tests.
  if (p[0] === 'api' && p[1] === 'eval' && p[2] === 'conversations' && m === 'POST') {
    if (!config.evalHooks) throw new Http(404, 'eval hooks are off (set EVAL_HOOKS=1)');
    const b = await readBody(req);
    if (!p[3]) return evalStart(b);
    const c = need(store.conversation(p[3]));
    if (p[4] !== 'messages' || c.source !== 'eval') throw new Http(404, 'not found');
    return { messages: (await agent.receive(c.id, text(b))).map((t) => ({ text: t })) };
  }

  // The webhook only says "look at this AWB". Everything we act on is read from the TMS itself.
  if (url.pathname === '/api/webhooks/tms' && m === 'POST') {
    const b = await readBody(req), awb = b.awb ?? b.data?.awb ?? b.ndr?.awb;
    if (typeof awb === 'string') tms.ndrFor(awb).then((n) => { if (n && n.status !== 'closed') store.saveNdr(n); }).catch((e) => log('webhook_error', { why: e.message }));
    return { ok: true };
  }

  // Everything below is the ops desk.
  if (!deskAllowed(req)) { res.writeHead(401, { 'www-authenticate': 'Basic realm="NDR desk"' }); res.end('Login required'); return; }
  if (url.pathname === '/' && m === 'GET') return html(pages.console);
  if (p[0] !== 'api') throw new Http(404, 'not found');

  if (p[1] === 'metrics') return store.metrics(q('source'));
  if (p[1] === 'demo' && m === 'POST') {
    const b = await readBody(req);
    if (!REASONS.includes(b.reason)) throw new Http(400, 'unknown reason');
    const ndr: Ndr = await tms.createNdr(b.reason, ['en', 'hi', 'ta'].includes(b.language) ? b.language : 'en', String(b.name || 'Demo Customer').slice(0, 40));
    store.saveNdr(ndr); store.markContacted(ndr.awb);
    const c = await agent.start(ndr, 'demo');
    return { id: c.id, chat: `/chat/${c.token}` };
  }
  if (p[1] === 'conversations' && !p[2]) {
    const { total, rows } = store.list({ status: q('status'), reason: q('reason'), brand: q('brand'), lang: q('lang'), source: q('source'), q: q('q'), page: Number(q('page') ?? 1) });
    return { total, rows: rows.map(row) };
  }
  if (p[1] === 'conversations' && p[2]) {
    const c = need(store.conversation(p[2])), what = p[3];
    if (!what && m === 'GET') return { ...row(c), chat: `/chat/${c.token}`, address: c.ndr.address, remark: c.ndr.courier_remark, items: c.ndr.items, attempted_at: c.ndr.attempted_at, done: c.state.done,
      messages: store.messages(c.id), events: store.events(c.awb), days: [0, 1, 2, 3].map((n) => addDays(today(), n)) };
    if (what === 'timeline' && m === 'GET') return c.source === 'eval' ? { timeline: [] } : { timeline: (await tms.shipment(c.awb)).timeline ?? [] };
    if (m !== 'POST') throw new Http(405, 'method not allowed');
    const b = await readBody(req);
    try {
      if (what === 'takeover') await agent.setMode(c.id, 'human');
      else if (what === 'release') await agent.setMode(c.id, 'agent');
      else if (what === 'message') await agent.humanSend(c.id, text(b));
      else if (what === 'nudge') await agent.nudge(c.id);
      else if (what === 'action' && b.action === 'rto') await agent.humanWrite(c.id, { action: 'rto' });
      else if (what === 'action' && b.action === 'reattempt' && /^\d{4}-\d\d-\d\d$/.test(b.date) && ['morning', 'afternoon', 'evening'].includes(b.slot)) await agent.humanWrite(c.id, { action: 'reattempt', date: b.date, slot: b.slot });
      else throw new Http(400, 'unknown action');
    } catch (e) { throw e instanceof Http ? e : new Http(409, (e as Error).message); }
    return { ok: true };
  }
  throw new Http(404, 'not found');
}

const server = createServer(async (req, res) => {
  try {
    const out = await route(req, res);
    if (!res.headersSent) { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(out ?? {})); }
  } catch (e) {
    const status = e instanceof Http ? e.status : e instanceof TmsRejected ? 422 : e instanceof TmsUnavailable ? 503 : 500;
    if (status >= 500) log('http_error', { path: req.url?.split('?')[0]?.replace(/\/chat\/.*/, '/chat/…'), why: (e as Error).message });
    if (!res.headersSent) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: status === 500 ? 'internal error' : (e as Error).message })); }
  }
});
server.requestTimeout = 0; // an eval call may wait out a TMS rate-limit window
server.listen(config.port, () => log('listening', { port: String(config.port), llm: config.llmEnabled ? config.llmModels.join(' + ') : 'rules only', evalHooks: config.evalHooks }));
const stop = startJobs(store, tms, agent);
process.on('SIGTERM', () => { stop(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); });
