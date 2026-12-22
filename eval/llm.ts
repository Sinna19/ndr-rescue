/** For evals only: waits for Groq's quota instead of falling back, and counts the calls that still failed. */
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from '../src/config.ts';
import { QuotaError, understandLlm } from '../src/llm.ts';
import type { LlmFn } from '../src/understand.ts';

export const calls = { ok: 0, failed: 0 };
export const evalLlm: LlmFn | null = !config.llmEnabled ? null : async (text, last) => {
  for (;;) {
    try { const r = await understandLlm(text, last); calls.ok++; return r; } catch (e) {
      // A wait of more than two minutes means the daily quota is gone.
      if (e instanceof QuotaError && e.waitMs < 120_000) { await sleep(e.waitMs + 200); continue; }
      calls.failed++; throw e;
    }
  }
};
export const label = config.llmEnabled ? config.llmModels.join(' + ') : 'rules only (no GROQ_API_KEY)';
export const callReport = () => config.llmEnabled ? `LLM calls: ${calls.ok} answered, ${calls.failed} fell back to the rules` : '';
