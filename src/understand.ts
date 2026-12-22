import { config } from './config.ts';
import { mask, log, type Known } from './pii.ts';
import { looksLikeAddress, normalize, understandRules, type Understanding } from './rules.ts';
import { understandLlm, type LlmResult } from './llm.ts';

export interface Context { expecting: string | null; lastAgent: string; known: Known }
export type LlmFn = (masked: string, maskedLastAgent: string) => Promise<LlmResult>;

const ADDRESS_STEPS = ['address', 'house', 'pincode', 'landmark'];

/** Text goes to the LLM only when it cannot hold an address and is worth a call. */
export function mayUseLlm(text: string, expecting: string | null, rules: Understanding): boolean {
  if (rules.stop || rules.address) return false;
  if (looksLikeAddress(text)) return false;
  // While we are waiting for an address, anything we do not recognise might be one.
  if (expecting && ADDRESS_STEPS.includes(expecting)) return false;
  const words = normalize(text).split(/\s+/).length;
  const plainYesNo = words <= 3 && (rules.yes || rules.no) && !rules.day && !rules.slot;
  // "kal shaam ko bhej do": the rules read this exactly, so do not spend a call from the daily quota.
  const plainSlot = words <= 8 && rules.day && rules.slot && !rules.no && !rules.rto && !rules.discount && !rules.abuse;
  return !plainYesNo && !plainSlot;
}

export async function understand(text: string, ctx: Context, onUsage?: (r: LlmResult) => void, llm: LlmFn | null = config.llmEnabled ? understandLlm : null): Promise<Understanding> {
  const rules = understandRules(text, ctx.expecting);
  if (!llm || !mayUseLlm(text, ctx.expecting, rules)) return rules;
  try {
    const r = await llm(mask(text, ctx.known).slice(0, 1500), mask(ctx.lastAgent, ctx.known));
    onUsage?.(r);
    const u: Understanding = {};
    for (const [k, v] of Object.entries(r.u)) if (v !== undefined) (u as Record<string, unknown>)[k] = v;
    // The model leads, but the rules win where they are exact: the script a message is written in, a request
    // for money (so the "no discounts" line is always said), and a date word ("parso" is a fixed day).
    if (rules.lang === 'hi' || rules.lang === 'ta') u.lang = rules.lang;
    else if (u.lang === 'hi') u.lang = 'hinglish';
    if (rules.discount) u.discount = true;
    if (rules.day) u.day = rules.day;
    if (rules.faq) u.faq ??= rules.faq;
    if (u.rto) u.no = undefined; // "I told you, I never ordered it" agrees with the return
    return u;
  } catch (e) {
    log('llm_fallback', { why: (e as Error).name });
    return rules;
  }
}
