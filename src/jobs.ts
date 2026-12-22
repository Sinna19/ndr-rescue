import type { Agent } from './agent.ts';
import { config } from './config.ts';
import type { Store } from './db.ts';
import { log } from './pii.ts';
import type { Tms } from './tms.ts';

/** Runs f now and then every ms, never overlapping with itself. */
function every(ms: number, name: string, f: () => Promise<unknown>) {
  let on = true, timer: NodeJS.Timeout;
  const loop = async () => {
    try { await f(); } catch (e) { log('job_error', { job: name, why: (e as Error).message }); }
    if (on) timer = setTimeout(loop, ms);
  };
  timer = setTimeout(loop, 500);
  return () => { on = false; clearTimeout(timer); };
}

export async function outreachOnce(store: Store, agent: Agent) {
  if (config.outreachMax && store.metrics('live').contacted >= config.outreachMax) return;
  for (const n of store.uncontacted(1)) { await agent.start(n, 'live'); store.markContacted(n.awb); }
}

export function startJobs(store: Store, tms: Tms, agent: Agent) {
  const jobs = [
    every(20_000, 'retry writes', () => agent.retryPending()),
    every(30_000, 'reminders', () => agent.chaseSilent()),
  ];
  if (config.outreach) {
    // The webhook is a head start; it drops events, so polling is what we rely on.
    if (config.publicUrl) tms.registerWebhook(`${config.publicUrl}/api/webhooks/tms`).catch((e) => log('webhook_register_failed', { why: e.message }));
    jobs.push(every(config.pollMinutes * 60_000, 'poll', async () => {
      let fresh = 0;
      for await (const n of tms.openNdrs()) if (store.saveNdr(n)) fresh++;
      log('poll_done', { fresh, backlog: store.backlog() });
    }));
    // Newest failure first, so a backlog never delays someone who can still be reached in 30 minutes.
    jobs.push(every(Math.round(60_000 / config.outreachPerMin), 'outreach', () => outreachOnce(store, agent)));
  }
  return () => jobs.forEach((s) => s());
}
