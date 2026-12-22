/** In-process copy of the TMS sandbox, as observed on 22 Dec 2026, with switchable faults. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { addDays, today, weekday } from '../src/time.ts';

export interface Faults { error500: number; loseWrites: number; limit: number }

export async function mockTms(faults: Partial<Faults> = {}, port = 0) {
  const f: Faults = { error500: 0, loseWrites: 0, limit: Infinity, ...faults };
  const ships = new Map<string, any>(), ndrs: any[] = [], idem = new Map<string, any>();
  let calls = 0, n = 0;
  const add = (o: any = {}) => {
    const awb = `DLVM${1000 + n}`;
    const ndr = { ndr_id: `NDRM${1000 + n++}`, awb, brand: 'Plum', reason_code: 'CUSTOMER_NOT_REACHABLE', courier_remark: 'Phone switched off, no answer at door', attempt_no: 1, attempted_at: new Date().toISOString(), payment_mode: 'COD', cod_amount: 399,
      customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: 'en' }, address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' }, items: [{ sku: 'S', name: 'Kurta', qty: 1 }], ...o };
    ndrs.push(ndr);
    ships.set(awb, { awb, status: 'NDR', payment_mode: 'COD', address: ndr.address, next_attempt: null, opted_out: false, payment_link: null, timeline: [{ at: ndr.attempted_at, event: 'DELIVERY_FAILED', detail: ndr.reason_code }] });
    return ndr;
  };
  const server = createServer(async (req, res) => {
    calls++;
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {}, url = new URL(req.url!, 'http://x'), p = url.pathname.split('/').filter(Boolean);
    const send = (s: number, b: any, h: any = {}) => { res.writeHead(s, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(b)); };
    const err = (s: number, code: string) => send(s, { error: { code, message: code } });
    if (calls > f.limit) { f.limit = Infinity; return send(429, { error: { code: 'RATE' } }, { 'retry-after': '1' }); }
    if (Math.random() < f.error500) return err(500, 'INTERNAL');
    if (p[1] === 'ndr' && req.method === 'GET') {
      const awb = url.searchParams.get('awb');
      const rows = ndrs.map((x) => ({ ...x, status: ships.get(x.awb).status === 'NDR' ? 'open' : 'closed' })).filter((x) => (awb ? x.awb === awb : x.status === 'open'));
      const page = Number(url.searchParams.get('page') ?? 1), per = Number(url.searchParams.get('per_page') ?? 50);
      return send(200, { data: rows.slice((page - 1) * per, page * per), total: rows.length, next_page: page * per < rows.length ? page + 1 : null });
    }
    if (p[1] === 'sandbox' && p[2] === 'tenants') return send(201, { api_key: 'mock-key' });
    if (p[1] === 'sandbox') return send(201, add({ reason_code: body.reason_code, customer: { name: body.customer_name, phone: '9167021521', preferred_language: body.language } }));
    if (p[1] === 'webhooks') return send(201, {});
    if (p[1] === 'pincodes') { const v = /^[1-9]\d{5}$/.test(p[2]!); return send(200, { pincode: p[2], valid: v, serviceable: v && p[2] !== '560001' }); }
    const s = ships.get(p[2]!);
    if (!s) return err(404, 'NOT_FOUND');
    if (req.method === 'GET') return send(200, s);
    const key = req.headers['idempotency-key'] as string | undefined;
    const answer = (b: any) => { if (Math.random() < f.loseWrites) res.destroy(); else send(200, b); };
    if (key && idem.has(key)) return answer(idem.get(key));
    if (s.opted_out && p[3] !== 'opt-out') return err(409, 'OPTED_OUT');
    const ev = (event: string, detail = '') => s.timeline.push({ at: new Date().toISOString(), event, detail });
    if (p[3] === 'reattempt') {
      if (body.date < today() || body.date > addDays(today(), 3) || weekday(body.date) === 0) return err(422, 'BAD_DATE');
      s.status = 'REATTEMPT_SCHEDULED'; s.next_attempt = { date: body.date, slot: body.slot }; ev('REATTEMPT_SCHEDULED', `${body.date} ${body.slot}`);
    } else if (p[3] === 'address') {
      if (body.pincode === '560001') return err(422, 'NOT_SERVICEABLE');
      s.address = body; ev('ADDRESS_UPDATED');
    } else if (p[3] === 'payment-mode') { s.payment_mode = 'PREPAID_PENDING'; s.payment_link = `https://pay.example/${s.awb}`; ev('PAYMENT_LINK_SENT'); }
    else if (p[3] === 'rto') { s.status = 'RTO_CONFIRMED'; ev('RTO_CONFIRMED'); }
    else if (p[3] === 'opt-out') { s.opted_out = true; ev('CUSTOMER_OPTED_OUT'); }
    const { timeline, ...view } = structuredClone(s);
    if (key) idem.set(key, view);
    answer(view);
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, faults: f, add, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
    ship: (awb: string) => ships.get(awb), count: (awb: string, e: string) => ships.get(awb).timeline.filter((t: any) => t.event === e).length, calls: () => calls,
  };
}
if (import.meta.main) { const m = await mockTms({ error500: 0.1, loseWrites: 0.2 }, Number(process.env.MOCK_PORT ?? 4000)); for (let i = 0; i < 60; i++) m.add(); console.log(`mock TMS on ${m.url}`); }
