/**
 * The conversation agent. Understanding (what did they say?) comes from understand.ts;
 * everything here is plain code (what do we do about it?), so every write can be traced
 * to a rule. Nothing is written to the TMS until the customer confirms a summary.
 */
import { createHash } from 'node:crypto';
import { brandConfig, config, type Allowed, type Lang } from './config.ts';
import type { Action, Conversation, Source, State, Store } from './db.ts';
import { log, type Known } from './pii.ts';
import { say } from './replies.ts';
import { actionable, type Understanding } from './rules.ts';
import { dayProblem, now, suggestDay, type Slot } from './time.ts';
import { TmsRejected, Tms, type Ndr, type Shipment, type WriteAction } from './tms.ts';
import { understand, type LlmFn } from './understand.ts';

type Written = { kind: 'ok'; shipment?: Shipment } | { kind: 'rejected'; code: string } | { kind: 'deferred' };

/** Pincode prefix to city, so a corrected pincode does not keep the old city. */
const CITY: Record<string, string> = { 110: 'Delhi', 400: 'Mumbai', 411: 'Pune', 412: 'Pune', 560: 'Bengaluru', 600: 'Chennai', 641: 'Coimbatore', 500: 'Hyderabad', 226: 'Lucknow', 800: 'Patna', 801: 'Patna', 302: 'Jaipur' };
const isAddressIssue = (c: Conversation) => c.ndr.reason_code === 'ADDRESS_ISSUE' || c.ndr.reason_code === 'WRONG_ADDRESS';

export class Agent {
  private store: Store;
  private tms: Tms;
  private llm: LlmFn | null | undefined;
  private clients = new Map<string, Tms>(); // conversations that use their own TMS key (eval hooks)
  private locks = new Map<string, Promise<unknown>>();
  private pins = new Map<string, { ok: boolean; valid: boolean; at: number }>();

  constructor(store: Store, tms: Tms, llm?: LlmFn | null) { this.store = store; this.tms = tms; this.llm = llm; }

  /** One thing at a time per shipment, so two quick messages cannot both book. */
  private async locked<T>(key: string, f: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(f);
    this.locks.set(key, run);
    try { return await run; } finally { if (this.locks.get(key) === run) this.locks.delete(key); }
  }
  private tmsFor(c: Conversation) { return this.clients.get(c.id) ?? this.tms; }

  // ---- starting -----------------------------------------------------------

  /** Starting twice for the same shipment returns the same conversation. */
  start(ndr: Ndr, source: Source, tms?: Tms): Promise<Conversation> {
    return this.locked(ndr.awb, async () => {
      const existing = this.store.byAwb(ndr.awb);
      if (existing) { if (tms) this.clients.set(existing.id, tms); return existing; }
      const shipment = await (tms ?? this.tms).shipment(ndr.awb, source === 'live' ? 'background' : 'live');
      const c = this.store.createConversation(ndr, source, this.firstLang(ndr));
      if (tms) this.clients.set(c.id, tms);
      this.store.event(c.awb, 'NDR_RECEIVED', `${ndr.reason_code}, attempt ${ndr.attempt_no}`);
      if (isAddressIssue(c)) c.state.expecting = 'address';
      // The sandbox gives every test NDR the same phone, so number-wide opt-out applies to live conversations only.
      if (shipment.opted_out || (source === 'live' && this.store.optedOut(ndr.customer.phone))) {
        c.status = 'opted_out'; this.store.event(c.awb, 'NOT_CONTACTED', 'customer has opted out');
      } else if (shipment.status !== 'NDR') {
        c.status = 'closed'; c.note = `already ${shipment.status} in TMS`; this.store.event(c.awb, 'NOT_CONTACTED', c.note);
      } else {
        this.send(c, say.opening(c.lang, ndr.reason_code, {
          name: ndr.customer.name, brand: ndr.brand, item: ndr.items[0]?.name ?? 'parcel', amount: ndr.cod_amount, formal: brandConfig(ndr.brand).tone === 'formal',
        }));
        this.store.event(c.awb, 'CUSTOMER_CONTACTED', `chat, ${c.lang}`);
      }
      this.store.save(c);
      return c;
    });
  }
  private firstLang(n: Ndr): Lang {
    const l = n.customer.preferred_language as Lang | null, ok = brandConfig(n.brand).languages;
    return l && ok.includes(l) ? l : ok.includes('en') ? 'en' : ok[0]!;
  }

  private send(c: Conversation, text: string, sender: 'agent' | 'human' = 'agent') {
    this.store.addMessage(c.id, sender, text);
    c.last_agent_at = now();
  }

  // ---- incoming message ---------------------------------------------------

  /** Handles one customer message and returns the replies, once all TMS writes have settled. */
  receive(id: string, text: string): Promise<string[]> {
    const awb = this.store.conversation(id)?.awb;
    if (!awb) throw new Error('no such conversation');
    return this.locked(awb, async () => {
      const c = this.store.conversation(id)!;
      const lastAgent = this.store.messages(id).filter((m) => m.sender !== 'customer').at(-1)?.text ?? '';
      this.store.addMessage(id, 'customer', text);
      c.last_customer_at = now();
      if (c.status === 'opted_out') { this.store.save(c); return []; }

      const u = await understand(text, { expecting: c.state.expecting, lastAgent, known: this.known(c) }, (r) => this.store.usage(id, r.inputTokens, r.outputTokens, r.inr), this.llm);
      if (u.lang && brandConfig(c.ndr.brand).languages.includes(u.lang)) c.lang = u.lang;

      // STOP is honoured even while a person has the chat.
      if (c.mode === 'human' && !u.stop) { this.store.save(c); return []; }
      let replies: string[];
      try { replies = await this.respond(c, u); }
      catch (e) {
        log('agent_error', { awb: c.awb, why: (e as Error).message });
        replies = [this.handover(c, 'agent error')];
      }
      for (const r of replies) this.send(c, r);
      this.store.save(c);
      return replies;
    });
  }

  private known(c: Conversation): Known {
    const d = c.state.draft;
    return { name: c.ndr.customer.name, phone: c.ndr.customer.phone, line1: d.line1 ?? c.ndr.address.line1, landmark: d.landmark, pincode: c.ndr.address.pincode };
  }

  private async respond(c: Conversation, u: Understanding): Promise<string[]> {
    const l = c.lang, s = c.state, done = s.done;

    if (u.stop) {
      // Stop messaging first; telling the TMS can be retried later.
      c.status = 'opted_out'; c.mode = 'agent'; c.outcome = done.reattempt || done.rto ? c.outcome : 'opted_out'; s.pending = null; s.expecting = null;
      if (c.source === 'live') this.store.optOut(c.ndr.customer.phone);
      this.store.event(c.awb, 'OPT_OUT', 'customer sent STOP');
      this.store.save(c);
      await this.write(c, 'opt-out', {});
      return [say.optedOut(l)];
    }
    if (u.human) return [this.handover(c, 'customer asked for a person')];
    if (u.delivered) return [this.handover(c, 'customer says it was already delivered')];
    if (u.alreadyPaid) return [this.handover(c, 'customer says they already paid')];

    // Already booked or returned: a change is a second write on a live order, so a person makes it.
    if (done.rto || done.reattempt) {
      const sameSlot = done.reattempt && (!u.day || u.day === done.reattempt.day) && (!u.slot || u.slot === done.reattempt.slot);
      const wantsChange = done.rto ? actionable(u) && !u.rto || u.wantsIt : u.rto || ((u.day || u.slot) && !sameSlot);
      if (wantsChange) {
        if (done.reattempt) { this.handover(c, 'customer wants to change a booked delivery'); return [say.alreadyBooked(l, done.reattempt.day, done.reattempt.slot)]; }
        return [this.handover(c, 'customer changed their mind after a return')];
      }
      if (!u.address && !u.prepaid && !s.pending) {
        if (u.faq) return [this.faq(c, u.faq)];
        return u.abuse ? [] : [say.allSet(l)];
      }
    }

    if (u.abuse && !actionable(u) && !u.discount && !(s.pending && u.yes)) {
      if (c.status === 'closed') return [];
      c.status = 'closed'; c.outcome ??= 'closed_politely'; c.resolved_at ??= now(); s.pending = null;
      this.store.event(c.awb, 'CLOSED_POLITELY', 'abusive message, nothing written');
      return [say.politeClose(l)];
    }
    if (c.status === 'closed') { c.status = 'open'; if (c.outcome === 'closed_politely') { c.outcome = null; c.resolved_at = null; } }

    const out: string[] = [];
    if (u.discount) { out.push(say.noPromise(l)); this.store.event(c.awb, 'DISCOUNT_DECLINED'); }
    if (u.faq) out.push(this.faq(c, u.faq));

    const before = JSON.stringify(s.draft);
    const problem = await this.merge(c, u);
    if (problem) return [[...out, problem].join('\n')];
    if (s.draft.prepaid && !this.allowed(c, 'prepaid')) return [this.handover(c, 'online payment is off for this brand')];
    const changed = JSON.stringify(s.draft) !== before;
    if (c.status === 'needs_human' && (changed || (s.pending && u.yes))) c.status = 'open';

    if (s.pending && !changed && !u.no && (u.yes || actionable(u))) return [...out, ...(await this.execute(c))];
    if (s.pending && !changed && u.no) {
      const wasRto = s.pending === 'rto';
      s.draft = {}; s.pending = null; s.expecting = isAddressIssue(c) && !done.address ? 'address' : 'day';
      return [`${say.whatToChange(l)} ${wasRto || s.expecting === 'day' ? say.askDay(l) : say.question(l, c.ndr.reason_code)}`];
    }

    const understood = changed || u.yes || u.no || u.wantsIt || u.discount || u.faq || u.addressOk || u.day || u.slot || u.anySlot;
    if (understood) s.confused = 0;
    else if (u.offtopic) out.push(say.redirect(l));
    else {
      if (++s.confused >= 3) return [this.handover(c, 'agent could not understand the customer')];
      out.push(say.notUnderstood(l));
    }
    return [[...out, this.ask(c)].join(' ')];
  }

  // ---- collecting ---------------------------------------------------------

  /** Folds the message into the draft. Returns a reply only if something is wrong with what they gave. */
  private async merge(c: Conversation, u: Understanding): Promise<string | null> {
    const l = c.lang, s = c.state, d = s.draft;
    const first = s.expecting === 'opening' || (s.expecting === 'address' && !d.line1);
    const day = u.day, positive = u.day || u.slot || u.anySlot || u.prepaid || u.address;

    if (u.rto && !u.day) { s.draft = { rto: true }; s.suggestDay = undefined; return null; }
    if (d.rto && (positive || u.wantsIt)) { d.rto = undefined; s.pending = null; }
    if (u.addressOk) s.addressOk = true;
    if (u.prepaid && !s.done.prepaid) d.prepaid = true;
    if (u.slot) d.slot = u.slot;
    else if (u.anySlot) d.slot ??= 'afternoon';
    if (day) { d.day = day; s.suggestDay = undefined; }
    else if (s.suggestDay && u.yes) { d.day = s.suggestDay; s.suggestDay = undefined; }
    else if (s.suggestDay && u.no) s.suggestDay = undefined;

    if (!s.pending && !positive && first) {
      if (u.yes && c.ndr.reason_code === 'COD_NOT_READY') d.prepaid = true;
      if (u.no && !u.wantsIt && !u.discount && !u.yes && ['CUSTOMER_REFUSED', 'CUSTOMER_NOT_REACHABLE'].includes(c.ndr.reason_code)) { d.rto = true; return null; }
    }

    const a = u.address;
    if (a) {
      if (a.line1) d.line1 = s.expecting === 'house' && d.line1 && !d.line1.includes(a.line1) ? `${a.line1}, ${d.line1}` : a.line1;
      if (a.landmark !== undefined) d.landmark = a.landmark;
      if (a.badPincode) { d.pincode = undefined; s.pending = null; s.expecting = 'pincode'; this.store.event(c.awb, 'PINCODE_REJECTED', 'not 6 digits'); return say.badPincode(l, a.badPincode); }
      if (a.pincode) {
        const p = await this.checkPincode(c, a.pincode);
        if (p !== 'ok') {
          d.pincode = undefined; s.pending = null; s.expecting = 'pincode';
          this.store.event(c.awb, 'PINCODE_REJECTED', p);
          return p === 'invalid' ? say.badPincode(l, a.pincode) : say.notServed(l, a.pincode);
        }
        d.pincode = a.pincode;
        // Only the pincode was wrong: keep the street we already have.
        if (!d.line1 && !a.landmark && /pincode/i.test(c.ndr.courier_remark)) { d.line1 = c.ndr.address.line1; d.landmark ??= ''; }
      }
    } else if (s.expecting === 'landmark' && u.no) d.landmark = '';

    if (d.day) {
      const why = dayProblem(d.day, d.slot);
      if (why) {
        s.suggestDay = suggestDay(d.day, d.slot); d.day = undefined; s.pending = null; s.expecting = 'day';
        return say.badDay(l, why, s.suggestDay);
      }
    }
    return null;
  }

  private async checkPincode(c: Conversation, pin: string): Promise<'ok' | 'invalid' | 'not served'> {
    let hit = this.pins.get(pin);
    if (!hit || now() - hit.at > 24 * 3600_000) {
      try {
        const r = await this.tmsFor(c).pincode(pin);
        hit = { ok: r.serviceable, valid: r.valid, at: now() };
        this.pins.set(pin, hit);
      } catch { return 'ok'; } // the TMS checks again on write
    }
    return !hit.valid ? 'invalid' : hit.ok ? 'ok' : 'not served';
  }

  /** Works out the next question from what is still missing. */
  private ask(c: Conversation): string {
    const l = c.lang, s = c.state, d = s.draft;
    const next = (e: State['expecting'], text: string) => { s.pending = null; s.expecting = e; return text; };

    if (s.suggestDay) return next('day', say.askDay(l));
    if (d.rto) { s.pending = 'rto'; s.expecting = 'confirm'; return say.confirmRto(l); }

    const startedAddress = d.line1 || d.pincode || d.landmark;
    const addressDue = startedAddress || (isAddressIssue(c) && !s.done.address && !s.addressOk);
    if (addressDue) {
      if (!startedAddress) return next('address', say.question(l, c.ndr.reason_code));
      if (!d.line1 || !/\d/.test(d.line1)) return next('house', say.askHouse(l));
      if (!d.pincode) return next('pincode', say.askPincode(l));
      if (d.landmark === undefined) return next('landmark', say.askLandmark(l));
    }
    if (d.day && !d.slot) return next('slot', say.askSlot(l, d.day));
    if (d.slot && !d.day && !startedAddress && !d.prepaid) return next('day', say.askDay(l));
    if (startedAddress || d.prepaid || (d.day && d.slot)) {
      s.pending = 'fix'; s.expecting = 'confirm';
      return say.confirmFix(l, { day: d.day, slot: d.slot, prepaid: d.prepaid, address: startedAddress ? [d.line1, d.landmark, `${this.city(c)} ${d.pincode}`].filter(Boolean).join(', ') : undefined });
    }
    if (s.done.address || s.done.prepaid || s.expecting !== 'opening' || c.last_customer_at) {
      if (['CUSTOMER_REFUSED', 'COD_NOT_READY'].includes(c.ndr.reason_code) && s.expecting === 'opening') return say.question(l, c.ndr.reason_code);
      return next('day', say.askDay(l));
    }
    return say.question(l, c.ndr.reason_code);
  }
  private city(c: Conversation) { return CITY[c.state.draft.pincode?.slice(0, 3) ?? ''] ?? c.ndr.address.city; }
  private allowed(c: Conversation, a: Allowed) { return brandConfig(c.ndr.brand).allowed_actions.includes(a); }

  private faq(c: Conversation, k: NonNullable<Understanding['faq']>) {
    return say.faq(c.lang, k, { brand: c.ndr.brand, item: c.ndr.items[0]?.name ?? 'parcel', amount: c.ndr.cod_amount, awb: c.awb, booked: c.state.done.reattempt });
  }
  private handover(c: Conversation, why: string): string {
    c.status = 'needs_human'; c.note = why; c.state.pending = null; c.state.confused = 0;
    this.store.event(c.awb, 'HANDED_TO_OPS', why);
    return say.handover(c.lang);
  }

  // ---- writing back -------------------------------------------------------

  /** The customer said yes. Queue every write first, then carry them out in order. */
  private async execute(c: Conversation): Promise<string[]> {
    const s = c.state, d = s.draft;
    const need: Allowed[] = [...(d.rto ? ['rto' as const] : []), ...(d.line1 ? ['address' as const] : []), ...(d.prepaid ? ['prepaid' as const] : []), ...(d.day ? ['reattempt' as const] : [])];
    if (need.some((a) => !this.allowed(c, a))) return [this.handover(c, `${need.join(' + ')} is not allowed for ${c.ndr.brand}`)];
    if (d.day && dayProblem(d.day, d.slot)) { // confirmed long after we asked
      const why = dayProblem(d.day, d.slot)!; s.suggestDay = suggestDay(d.day, d.slot); d.day = undefined; s.pending = null; s.expecting = 'day';
      return [say.badDay(c.lang, why, s.suggestDay)];
    }
    this.store.event(c.awb, 'CUSTOMER_CONFIRMED', need.join(' + '));
    if (d.rto) this.queue(c, 'rto', { reason: c.ndr.reason_code === 'CUSTOMER_REFUSED' ? 'Customer refused, confirmed on chat' : 'Customer does not want the order, confirmed on chat' });
    if (d.line1) this.queue(c, 'address', { line1: d.line1, landmark: d.landmark ?? '', city: this.city(c), pincode: d.pincode });
    if (d.prepaid) this.queue(c, 'payment-mode', { mode: 'prepaid' });
    if (d.day && d.slot) this.queue(c, 'reattempt', { date: d.day, slot: d.slot, note: 'Confirmed by customer on chat' });
    s.draft = {}; s.pending = null; s.expecting = null;
    this.store.save(c);
    return this.settle(c);
  }

  /** Same key for the same decision, however often it is tried. One re-attempt key per NDR means one booking per NDR. */
  private queue(c: Conversation, action: WriteAction, body: object): Action {
    const suffix = action === 'address' ? `:${createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 12)}` : '';
    return this.store.queueAction(c, action, body, `ndr-rescue:${c.ndr.ndr_id}:${action}${suffix}`);
  }
  private async write(c: Conversation, action: WriteAction, body: object) { return this.perform(c, this.queue(c, action, body)); }

  private async perform(c: Conversation, a: Action): Promise<Written> {
    if (a.status === 'done') return { kind: 'ok' };
    const tms = this.tmsFor(c), body = JSON.parse(a.body);
    const finish = (w: Written, detail = ''): Written => {
      if (w.kind === 'ok') { this.store.finishAction(a.id, 'done'); this.store.event(c.awb, `TMS_${a.action.toUpperCase().replace('-', '_')}`, detail); }
      if (w.kind === 'rejected') { this.store.finishAction(a.id, 'rejected', w.code); this.store.event(c.awb, 'TMS_REJECTED', `${a.action}: ${w.code}`); }
      return w;
    };
    try {
      if (a.action === 'reattempt' || a.action === 'rto') {
        // The desk or another vendor may have acted since we last looked. A different key would let us double-book.
        const now = await tms.shipment(c.awb);
        const mine = a.action === 'rto' ? now.status === 'RTO_CONFIRMED' : now.status === 'REATTEMPT_SCHEDULED' && now.next_attempt?.date === body.date && now.next_attempt?.slot === body.slot;
        if (mine) return finish({ kind: 'ok', shipment: now }, 'already in TMS');
        if (now.opted_out) return finish({ kind: 'rejected', code: 'OPTED_OUT' });
        if (now.status !== 'NDR') return finish({ kind: 'rejected', code: `ALREADY_${now.status}` });
      }
      const shipment = await tms.write(c.awb, a.action, body, a.idem);
      if (a.action === 'reattempt' && (shipment.next_attempt?.date !== body.date || shipment.next_attempt?.slot !== body.slot)) return finish({ kind: 'rejected', code: 'BOOKED_DIFFERENTLY' });
      return finish({ kind: 'ok', shipment }, a.action === 'reattempt' ? `${body.date} ${body.slot}` : '');
    } catch (e) {
      if (e instanceof TmsRejected) return finish({ kind: 'rejected', code: e.code });
      log('tms_deferred', { awb: c.awb, action: a.action, why: (e as Error).message });
      this.store.event(c.awb, 'TMS_RETRY_LATER', a.action);
      return { kind: 'deferred' };
    }
  }

  /** Carries out queued writes and turns the results into replies. Also used by the retry job. */
  private async settle(c: Conversation): Promise<string[]> {
    const l = c.lang, s = c.state, out: string[] = [];
    for (const a of this.store.pendingActions(c.id)) {
      const body = JSON.parse(a.body), w = await this.perform(c, a);
      if (w.kind === 'deferred') { out.push(say.delayed(l)); return [out.join(' ')]; }
      if (w.kind === 'rejected') {
        if (w.code === 'NOT_SERVICEABLE' || w.code === 'BAD_PINCODE' || w.code === 'INVALID_PINCODE') {
          s.draft = { line1: body.line1, landmark: body.landmark }; s.expecting = 'pincode'; this.dropQueued(c);
          return [...out, say.notServed(l, body.pincode)];
        }
        if (w.code === 'BAD_DATE') { s.expecting = 'day'; this.dropQueued(c); return [...out, say.askDay(l)]; }
        this.dropQueued(c);
        if (w.code === 'OPTED_OUT') { c.status = 'opted_out'; c.outcome = 'opted_out'; return []; }
        return [...out, this.handover(c, `TMS refused ${a.action}: ${w.code}`)];
      }
      if (a.action === 'address') { s.done.address = [body.line1, body.landmark, `${body.city} ${body.pincode}`].filter(Boolean).join(', '); c.outcome = 'address_update'; out.push(say.addressSaved(l)); }
      if (a.action === 'payment-mode') { s.done.prepaid = true; c.outcome = 'prepaid'; out.push(say.prepaidSaved(l, w.shipment?.payment_link)); }
      if (a.action === 'rto') { s.done.rto = true; c.outcome = 'rto'; c.status = 'returned'; c.resolved_at = now(); out.push(say.returned(l)); }
      if (a.action === 'reattempt') {
        s.done.reattempt = { day: body.date, slot: body.slot as Slot }; c.outcome = 'reattempt'; c.status = 'resolved'; c.resolved_at = now();
        out.push(say.booked(l, body.date, body.slot));
      }
      this.store.save(c);
    }
    // The address or payment is fixed, but the courier still needs a day.
    if (!s.done.reattempt && !s.done.rto && out.length) { s.expecting = 'day'; out.push(say.askDay(l)); }
    return out.length ? [out.join('\n')] : [];
  }
  private dropQueued(c: Conversation) { for (const a of this.store.pendingActions(c.id)) if (a.action !== 'opt-out') this.store.finishAction(a.id, 'rejected', 'earlier step failed'); }

  // ---- background jobs ----------------------------------------------------

  /** Finishes writes that were interrupted by an outage or a restart. */
  async retryPending() {
    for (const cid of new Set(this.store.pendingActions().map((a) => a.conversation_id))) {
      const awb = this.store.conversation(cid)?.awb;
      if (awb) await this.locked(awb, async () => {
        const c = this.store.conversation(cid)!;
        if (c.source === 'eval' && !this.clients.has(c.id)) return; // its key was only in memory
        const silent = c.status === 'opted_out';
        if (silent) { for (const a of this.store.pendingActions(cid)) await (a.action === 'opt-out' ? this.perform(c, a) : this.store.finishAction(a.id, 'rejected', 'opted out')); return; }
        const replies = (await this.settle(c)).filter((r) => r !== say.delayed(c.lang)); // do not repeat "please wait"
        for (const r of replies) this.send(c, r);
        this.store.save(c);
      });
    }
  }

  /** One reminder, then the ops team. */
  async chaseSilent() {
    for (const c of this.store.silent(0, now() - config.reminderMinutes * 60_000)) await this.nudge(c.id);
    for (const c of this.store.silent(1, now() - config.escalateMinutes * 60_000)) await this.nudge(c.id);
  }
  nudge(id: string) {
    return this.locked(this.store.conversation(id)!.awb, async () => {
      const c = this.store.conversation(id)!;
      if (c.status !== 'open' || c.mode !== 'agent') return;
      if (c.source === 'live' && this.store.optedOut(c.ndr.customer.phone)) { c.status = 'opted_out'; this.store.save(c); return; }
      if (c.reminders === 0) {
        c.reminders = 1;
        const last = this.store.messages(id).filter((m) => m.sender === 'agent').at(-1)?.text ?? '';
        this.send(c, `${say.reminder(c.lang)} ${c.last_customer_at ? last : say.question(c.lang, c.ndr.reason_code)}`);
        this.store.event(c.awb, 'REMINDER_SENT');
      } else {
        c.status = 'needs_human'; c.outcome ??= 'no_reply'; c.note = 'no reply after one reminder';
        this.store.event(c.awb, 'HANDED_TO_OPS', c.note);
      }
      this.store.save(c);
    });
  }

  // ---- ops desk -----------------------------------------------------------

  setMode(id: string, mode: 'agent' | 'human') {
    return this.locked(this.store.conversation(id)!.awb, async () => {
      const c = this.store.conversation(id)!;
      if (c.status === 'opted_out') throw new Error('customer has opted out');
      c.mode = mode;
      if (mode === 'agent' && c.status === 'needs_human') c.status = c.state.done.reattempt ? 'resolved' : c.state.done.rto ? 'returned' : 'open';
      this.store.event(c.awb, mode === 'human' ? 'TAKEN_OVER' : 'RETURNED_TO_AGENT');
      this.store.save(c);
    });
  }
  humanSend(id: string, text: string) {
    return this.locked(this.store.conversation(id)!.awb, async () => {
      const c = this.store.conversation(id)!;
      if (c.status === 'opted_out') throw new Error('customer has opted out');
      if (c.mode !== 'human') throw new Error('take over the conversation first');
      this.send(c, text, 'human');
      this.store.save(c);
    });
  }
  /** The desk books or returns by hand. Same queue, same keys, so it cannot double-book either. */
  humanWrite(id: string, w: { action: 'reattempt'; date: string; slot: Slot } | { action: 'rto' }) {
    return this.locked(this.store.conversation(id)!.awb, async () => {
      const c = this.store.conversation(id)!;
      if (c.mode !== 'human') throw new Error('take over the conversation first');
      if (c.state.done.reattempt || c.state.done.rto) throw new Error('this shipment already has an outcome; change it in the TMS');
      if (w.action === 'reattempt') {
        const why = dayProblem(w.date, w.slot);
        if (why) throw new Error(`cannot book that day: ${why}`);
        this.queue(c, 'reattempt', { date: w.date, slot: w.slot, note: 'Booked by ops desk' });
      } else this.queue(c, 'rto', { reason: 'Confirmed by ops desk' });
      this.store.event(c.awb, 'OPS_ACTION', w.action);
      const replies = await this.settle(c);
      for (const r of replies) this.send(c, r);
      this.store.save(c);
      return replies;
    });
  }
}
