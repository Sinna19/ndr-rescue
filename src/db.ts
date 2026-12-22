import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { now, type Slot } from './time.ts';
import type { Ndr, WriteAction } from './tms.ts';
import type { Lang } from './config.ts';

export type Status = 'open' | 'needs_human' | 'resolved' | 'returned' | 'closed' | 'opted_out';
export type Source = 'live' | 'eval' | 'demo';

/** What the customer has told us so far, and where we are in the conversation. */
export interface State {
  draft: { day?: string; slot?: Slot; line1?: string; landmark?: string; pincode?: string; prepaid?: boolean; rto?: boolean };
  pending: 'rto' | 'fix' | null;           // waiting for a yes/no on the draft
  suggestDay?: string;                     // an alternative day we offered
  expecting: 'opening' | 'address' | 'house' | 'pincode' | 'landmark' | 'day' | 'slot' | 'confirm' | null;
  done: { address?: string; prepaid?: boolean; reattempt?: { day: string; slot: Slot }; rto?: boolean };
  addressOk?: boolean;
  confused: number;
}
export interface Conversation {
  id: string; token: string; awb: string; source: Source; ndr: Ndr; lang: Lang; status: Status;
  mode: 'agent' | 'human'; outcome: string | null; note: string | null; state: State;
  reminders: number; created_at: number; last_agent_at: number | null; last_customer_at: number | null; resolved_at: number | null;
}
export interface Message { id: number; at: number; sender: 'agent' | 'customer' | 'human'; text: string }
export interface Action {
  id: number; conversation_id: string; awb: string; action: WriteAction; body: string; idem: string;
  status: 'pending' | 'done' | 'rejected'; error: string | null; at: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ndrs (awb TEXT PRIMARY KEY, data TEXT NOT NULL, attempted_at TEXT, seen_at INTEGER, contacted INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ndrs_todo ON ndrs(contacted, attempted_at);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, awb TEXT UNIQUE NOT NULL, source TEXT NOT NULL, ndr TEXT NOT NULL,
  lang TEXT NOT NULL, status TEXT NOT NULL, mode TEXT NOT NULL, outcome TEXT, note TEXT, state TEXT NOT NULL,
  reminders INTEGER DEFAULT 0, created_at INTEGER, last_agent_at INTEGER, last_customer_at INTEGER, resolved_at INTEGER);
CREATE INDEX IF NOT EXISTS conv_status ON conversations(status, source);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, conversation_id TEXT NOT NULL, at INTEGER, sender TEXT, text TEXT);
CREATE INDEX IF NOT EXISTS msg_conv ON messages(conversation_id);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, awb TEXT NOT NULL, at INTEGER, event TEXT, detail TEXT);
CREATE INDEX IF NOT EXISTS ev_awb ON events(awb);
CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY, conversation_id TEXT, awb TEXT, action TEXT, body TEXT, idem TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL, error TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS optouts (phone_hash TEXT PRIMARY KEY, at INTEGER);
CREATE TABLE IF NOT EXISTS llm_usage (id INTEGER PRIMARY KEY, conversation_id TEXT, at INTEGER, input INTEGER, output INTEGER, inr REAL);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
`;

const phoneHash = (p: string) => createHash('sha256').update(`ndr:${p.replace(/\D/g, '').slice(-10)}`).digest('hex');
const id = (n = 12) => randomBytes(n).toString('hex');

export class Store {
  db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;');
    this.db.exec(SCHEMA);
  }
  private one<T>(sql: string, ...a: any[]) { return this.db.prepare(sql).get(...a) as T | undefined; }
  private all<T>(sql: string, ...a: any[]) { return this.db.prepare(sql).all(...a) as T[]; }
  private run(sql: string, ...a: any[]) { return this.db.prepare(sql).run(...a); }

  private hydrate(r: any): Conversation { return { ...r, ndr: JSON.parse(r.ndr), state: JSON.parse(r.state) }; }

  /** Returns true when this NDR is new to us. */
  saveNdr(n: Ndr) {
    return this.run('INSERT OR IGNORE INTO ndrs (awb,data,attempted_at,seen_at) VALUES (?,?,?,?)', n.awb, JSON.stringify(n), n.attempted_at, now()).changes > 0;
  }
  uncontacted(limit: number): Ndr[] {
    return this.all<{ data: string }>('SELECT data FROM ndrs WHERE contacted=0 ORDER BY attempted_at DESC LIMIT ?', limit).map((r) => JSON.parse(r.data));
  }
  backlog() { return this.one<{ n: number }>('SELECT count(*) n FROM ndrs WHERE contacted=0')!.n; }
  markContacted(awb: string) { this.run('UPDATE ndrs SET contacted=1 WHERE awb=?', awb); }

  createConversation(ndr: Ndr, source: Source, lang: Lang): Conversation {
    const state: State = { draft: {}, pending: null, expecting: 'opening', done: {}, confused: 0 };
    const c = { id: `conv_${id()}`, token: id(16) };
    this.run(`INSERT INTO conversations (id,token,awb,source,ndr,lang,status,mode,state,created_at) VALUES (?,?,?,?,?,?,'open','agent',?,?)`,
      c.id, c.token, ndr.awb, source, JSON.stringify(ndr), lang, JSON.stringify(state), now());
    return this.conversation(c.id)!;
  }
  private find(where: string, v: string) {
    const r = this.one<any>(`SELECT * FROM conversations WHERE ${where}=?`, v);
    return r ? this.hydrate(r) : null;
  }
  conversation(cid: string) { return this.find('id', cid); }
  byAwb(awb: string) { return this.find('awb', awb); }
  byToken(t: string) { return this.find('token', t); }
  save(c: Conversation) {
    this.run('UPDATE conversations SET lang=?,status=?,mode=?,outcome=?,note=?,state=?,reminders=?,last_agent_at=?,last_customer_at=?,resolved_at=? WHERE id=?',
      c.lang, c.status, c.mode, c.outcome, c.note, JSON.stringify(c.state), c.reminders, c.last_agent_at, c.last_customer_at, c.resolved_at, c.id);
  }

  addMessage(cid: string, sender: Message['sender'], text: string) {
    this.run('INSERT INTO messages (conversation_id,at,sender,text) VALUES (?,?,?,?)', cid, now(), sender, text);
  }
  messages(cid: string) { return this.all<Message>('SELECT id,at,sender,text FROM messages WHERE conversation_id=? ORDER BY id', cid); }

  event(awb: string, event: string, detail = '') { this.run('INSERT INTO events (awb,at,event,detail) VALUES (?,?,?,?)', awb, now(), event, detail); }
  events(awb: string) { return this.all<{ at: number; event: string; detail: string }>('SELECT at,event,detail FROM events WHERE awb=? ORDER BY id', awb); }

  /** The row is written before the TMS call, so a crash mid-call is retried later with the same key. */
  queueAction(c: Conversation, action: WriteAction, body: unknown, idem: string): Action {
    this.run(`INSERT INTO actions (conversation_id,awb,action,body,idem,status,at) VALUES (?,?,?,?,?,'pending',?)
      ON CONFLICT(idem) DO UPDATE SET body=excluded.body, status='pending', error=NULL WHERE status='rejected'`, c.id, c.awb, action, JSON.stringify(body), idem, now());
    return this.one<Action>('SELECT * FROM actions WHERE idem=?', idem)!;
  }
  finishAction(aid: number, status: Action['status'], error: string | null = null) { this.run('UPDATE actions SET status=?,error=? WHERE id=?', status, error, aid); }
  pendingActions(cid?: string) {
    return cid ? this.all<Action>(`SELECT * FROM actions WHERE status='pending' AND conversation_id=? ORDER BY id`, cid)
      : this.all<Action>(`SELECT * FROM actions WHERE status='pending' ORDER BY id LIMIT 50`);
  }

  optOut(phone: string) { this.run('INSERT OR IGNORE INTO optouts VALUES (?,?)', phoneHash(phone), now()); }
  optedOut(phone: string) { return Boolean(this.one('SELECT 1 x FROM optouts WHERE phone_hash=?', phoneHash(phone))); }

  /** Conversations where the agent spoke last and has waited longer than the cut-off. */
  silent(reminders: number, before: number) {
    return this.all<any>(`SELECT * FROM conversations WHERE status='open' AND mode='agent' AND reminders=? AND last_agent_at<? AND (last_customer_at IS NULL OR last_customer_at<=last_agent_at) LIMIT 50`,
      reminders, before).map((r) => this.hydrate(r));
  }

  usage(cid: string, input: number, output: number, inr: number) { this.run('INSERT INTO llm_usage (conversation_id,at,input,output,inr) VALUES (?,?,?,?,?)', cid, now(), input, output, inr); }
  get(k: string) { return this.one<{ v: string }>('SELECT v FROM kv WHERE k=?', k)?.v; }
  set(k: string, v: string) { this.run('INSERT INTO kv VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v); }

  list(f: { status?: string; reason?: string; brand?: string; lang?: string; source?: string; q?: string; page?: number }) {
    const w: string[] = [], a: any[] = [];
    const eq = (sql: string, v?: string) => { if (v) { w.push(`${sql}=?`); a.push(v); } };
    if (f.status === 'taken_over') w.push(`mode='human'`); else eq('status', f.status);
    eq(`json_extract(ndr,'$.reason_code')`, f.reason); eq(`json_extract(ndr,'$.brand')`, f.brand); eq('lang', f.lang); eq('source', f.source);
    if (f.q) { w.push(`(awb LIKE ? OR json_extract(ndr,'$.customer.name') LIKE ?)`); a.push(`%${f.q}%`, `%${f.q}%`); }
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = this.one<{ n: number }>(`SELECT count(*) n FROM conversations ${where}`, ...a)!.n;
    const rows = this.all<any>(`SELECT * FROM conversations ${where} ORDER BY (status='needs_human') DESC, max(coalesce(last_customer_at,0),coalesce(last_agent_at,0)) DESC LIMIT 50 OFFSET ?`,
      ...a, 50 * Math.max((f.page ?? 1) - 1, 0)).map((r) => this.hydrate(r));
    return { total, rows };
  }

  metrics(source?: string) {
    const rows = this.all<any>(`SELECT id,status,outcome,mode,state,created_at,last_customer_at,resolved_at,json_extract(ndr,'$.attempted_at') failed_at FROM conversations ${source ? 'WHERE source=?' : ''}`, ...(source ? [source] : []));
    const inr = this.one<{ n: number }>(`SELECT coalesce(sum(u.inr),0) n FROM llm_usage u JOIN conversations c ON c.id=u.conversation_id ${source ? 'WHERE c.source=?' : ''}`, ...(source ? [source] : []))!.n;
    const median = (xs: number[]) => { const s = xs.sort((x, y) => x - y); return s.length ? Math.round(s[Math.floor((s.length - 1) / 2)]! / 60000) : null; };
    const n = (f: (r: any) => boolean) => rows.filter(f).length;
    const contacted = rows.length, rescued = n((r) => r.outcome === 'reattempt'), replied = n((r) => r.last_customer_at);
    const pct = (part: number, of: number) => of ? Math.round((1000 * part) / of) / 10 : 0;
    const outcomes: Record<string, number> = {};
    for (const r of rows) if (r.outcome) outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
    return {
      contacted, replied, resolved: n((r) => r.resolved_at), rescued,
      rescued_pct: pct(rescued, contacted), rescued_of_replied_pct: pct(rescued, replied),
      returned: n((r) => r.status === 'returned'), needs_human: n((r) => r.status === 'needs_human'), opted_out: n((r) => r.status === 'opted_out'),
      median_minutes_to_resolve: median(rows.filter((r) => r.resolved_at).map((r) => r.resolved_at - r.created_at)),
      median_minutes_failure_to_contact: median(rows.map((r) => r.created_at - Date.parse(r.failed_at)).filter((x) => x >= 0)),
      llm_cost_inr: Math.round(inr * 100) / 100, cost_per_rescue_inr: rescued && inr ? Math.round((inr / rescued) * 100) / 100 : null,
      outcomes, backlog: this.backlog(),
    };
  }
}
