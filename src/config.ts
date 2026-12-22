import { readFileSync } from 'node:fs';

const env = process.env;
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

export const config = {
  port: num(env.PORT, 3000),
  dbPath: env.DB_PATH ?? 'data/ndr.db',
  tmsUrl: (env.TMS_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
  tmsKey: env.TMS_API_KEY ?? '',
  publicUrl: (env.PUBLIC_URL ?? '').replace(/\/$/, ''),
  evalHooks: env.EVAL_HOOKS === '1',
  consolePassword: env.CONSOLE_PASSWORD ?? '',
  /** Automatic outreach to every open NDR. Off = only demo/eval conversations. */
  outreach: env.OUTREACH !== '0',
  outreachPerMin: num(env.OUTREACH_PER_MIN, 8),
  /** Stop after this many customers; 0 = no limit. For a demo, where seeded customers can never reply. */
  outreachMax: num(env.OUTREACH_MAX, 0),
  pollMinutes: num(env.POLL_MINUTES, 10),
  reminderMinutes: num(env.REMINDER_MINUTES, 45),
  escalateMinutes: num(env.ESCALATE_MINUTES, 45),
  /** Tried in order. Groq counts its free quota per model, so the second one is a spare tank. */
  llmModels: (env.LLM_MODEL || 'openai/gpt-oss-120b,openai/gpt-oss-20b').split(',').map((m) => m.trim()),
  groqKey: env.GROQ_API_KEY ?? '',
  llmEnabled: env.LLM !== 'off' && Boolean(env.GROQ_API_KEY),
  llmTimeoutMs: num(env.LLM_TIMEOUT_MS, 8000),
  /** USD per million tokens, for the cost-per-rescue metric. Change with the model. */
  llmInUsd: num(env.LLM_IN_USD, 0.33),
  llmOutUsd: num(env.LLM_OUT_USD, 0.71),
  usdInr: num(env.USD_INR, 90),
};

export type Lang = 'en' | 'hi' | 'hinglish' | 'ta';
export type Allowed = 'reattempt' | 'address' | 'prepaid' | 'rto';
export interface Brand { tone: 'warm' | 'formal'; allowed_actions: Allowed[]; languages: Lang[] }

const brands = JSON.parse(readFileSync(new URL('../config/brands.json', import.meta.url), 'utf8')) as Record<string, Partial<Brand>>;
export function brandConfig(name: string): Brand {
  return { ...(brands.default as Brand), ...(brands[name] ?? {}) };
}
