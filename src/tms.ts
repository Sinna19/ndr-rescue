import { config } from './config.ts';
import { log } from './pii.ts';
import type { Slot } from './time.ts';

export interface Ndr {
  ndr_id: string; awb: string; brand: string; reason_code: string; courier_remark: string;
  attempt_no: number; attempted_at: string; payment_mode: string; cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: { line1: string; city: string; pincode: string; landmark?: string | null };
  items: { sku: string; name: string; qty: number }[];
  status?: 'open' | 'closed';
}
export interface Shipment {
  awb: string; status: string; payment_mode: string; opted_out: boolean; payment_link?: string | null;
  next_attempt: { date: string; slot: Slot } | null;
  address: { line1: string; landmark?: string | null; city: string; pincode: string };
  timeline?: { at: string; event: string; detail: string }[];
}
type Priority = 'live' | 'background';

/** The TMS said no (4xx). Retrying will not help. */
export class TmsRejected extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(`${code}: ${message}`); this.status = status; this.code = code; }
}
/** The TMS did not give a usable answer. A write may or may not have happened. */
export class TmsUnavailable extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sliding-window limiter, one per API key. Background work (polling, outreach)
 * may only use part of the window, so a customer waiting for a reply never
 * queues behind a 40-page sweep.
 */
export class RateLimiter {
  private hits: number[] = [];
  private blockedUntil = 0;
  private limits: Record<Priority, number>;
  private windowMs: number;
  constructor(limits = { live: 28, background: 16 }, windowMs = 60_000) { this.limits = limits; this.windowMs = windowMs; }

  async take(p: Priority) {
    for (;;) {
      const t = Date.now();
      this.hits = this.hits.filter((h) => t - h < this.windowMs);
      const max = this.limits[p];
      if (t >= this.blockedUntil && this.hits.length < max) { this.hits.push(t); return; }
      const free = this.hits.length >= max ? this.hits[this.hits.length - max]! + this.windowMs - t : 0;
      await sleep(Math.max(free, this.blockedUntil - t, 5) + 5);
    }
  }
  pause(ms: number) { this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms); }
}

const limiters = new Map<string, RateLimiter>();
const limiterFor = (key: string) => {
  let l = limiters.get(key);
  if (!l) limiters.set(key, (l = new RateLimiter()));
  return l;
};

export interface TmsOptions { baseUrl?: string; limiter?: RateLimiter; baseDelayMs?: number; timeoutMs?: number; attempts?: number }

export class Tms {
  private key: string; private url: string; private limiter: RateLimiter;
  private baseDelay: number; private timeout: number; private attempts: number;

  constructor(key: string, o: TmsOptions = {}) {
    this.key = key;
    this.url = o.baseUrl ?? config.tmsUrl;
    this.limiter = o.limiter ?? limiterFor(key);
    this.baseDelay = o.baseDelayMs ?? 300;
    this.timeout = o.timeoutMs ?? 8000;
    this.attempts = o.attempts ?? 6;
  }

  /**
   * One logical call. Retries 5xx, timeouts, dropped connections and 429 with
   * exponential backoff and jitter. Writes MUST carry an idempotency key: the
   * same key goes out on every retry, so a write that succeeded but whose
   * response was lost is answered from the TMS's dedupe store, not repeated.
   */
  private async call<T>(method: string, path: string, o: { body?: unknown; idem?: string; priority?: Priority } = {}): Promise<T> {
    if (method === 'POST' && !o.idem) throw new Error('refusing a TMS write without an idempotency key');
    let last = '';
    for (let i = 0; i < this.attempts; i++) {
      if (i) await sleep(this.baseDelay * 2 ** (i - 1) * (0.5 + Math.random()));
      await this.limiter.take(o.priority ?? 'live');
      let status = 0, text = '', retryAfter = 0;
      try {
        const r = await fetch(this.url + path, {
          method,
          headers: {
            authorization: `Bearer ${this.key}`, 'content-type': 'application/json',
            ...(o.idem ? { 'idempotency-key': o.idem } : {}),
          },
          body: o.body === undefined ? undefined : JSON.stringify(o.body),
          signal: AbortSignal.timeout(this.timeout),
        });
        status = r.status;
        retryAfter = Number(r.headers.get('retry-after')) || 0;
        text = await r.text();
        if (r.ok) return JSON.parse(text) as T;
      } catch (e) {
        last = `no response (${(e as Error).name})`;
        log('tms_retry', { method, path: path.split('?')[0], try: i + 1, why: last });
        continue;
      }
      if (status === 429) { this.limiter.pause((retryAfter || 5) * 1000); last = '429'; i -= 0.5; continue; }
      if (status >= 500) { last = String(status); log('tms_retry', { method, path: path.split('?')[0], try: i + 1, why: last }); continue; }
      let err: { code?: string; message?: string } = {};
      try { err = JSON.parse(text).error ?? {}; } catch { /* not JSON */ }
      throw new TmsRejected(status, err.code ?? `HTTP_${status}`, err.message ?? '');
    }
    throw new TmsUnavailable(`TMS ${method} ${path.split('?')[0]} gave up: ${last}`);
  }

  listNdr(page: number, priority: Priority = 'background') {
    return this.call<{ data: Ndr[]; next_page: number | null; total: number }>('GET', `/v1/ndr?status=open&page=${page}&per_page=50`, { priority });
  }
  /** Walks every page. Rows that close mid-sweep can shift others onto an earlier page; the next sweep picks those up. */
  async *openNdrs(): AsyncGenerator<Ndr> {
    for (let page: number | null = 1; page; ) {
      const r = await this.listNdr(page);
      yield* r.data;
      page = r.next_page;
    }
  }
  async ndrFor(awb: string): Promise<Ndr | null> {
    const r = await this.call<{ data: Ndr[] }>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    return r.data[0] ?? null;
  }
  shipment(awb: string, priority: Priority = 'live') {
    return this.call<Shipment>('GET', `/v1/shipments/${encodeURIComponent(awb)}`, { priority });
  }
  pincode(pin: string) {
    return this.call<{ valid: boolean; serviceable: boolean }>('GET', `/v1/pincodes/${encodeURIComponent(pin)}`);
  }
  write(awb: string, action: WriteAction, body: unknown, idem: string) {
    return this.call<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/${action}`, { body, idem });
  }
  registerWebhook(url: string) {
    return this.call('POST', '/v1/webhooks', { body: { url }, idem: `webhook-${url}`, priority: 'background' });
  }
  createNdr(reason_code: string, language: string, customer_name: string) {
    return this.call<Ndr>('POST', '/v1/sandbox/ndr', { body: { reason_code, language, customer_name }, idem: `demo-${crypto.randomUUID()}` });
  }
  static async createTenant(name: string, baseUrl = config.tmsUrl): Promise<string> {
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${baseUrl}/v1/sandbox/tenants`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
      }).catch(() => null);
      if (r?.ok) return ((await r.json()) as { api_key: string }).api_key;
      await sleep(500 * 2 ** i);
    }
    throw new TmsUnavailable('could not create a sandbox tenant');
  }
}
export type WriteAction = 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out';
