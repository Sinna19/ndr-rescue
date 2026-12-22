/**
 * PII masking for anything that leaves our own database: LLM prompts and logs.
 * Known values (from the shipment) are masked exactly; patterns catch the rest.
 */
export interface Known { name?: string; phone?: string; line1?: string; landmark?: string; pincode?: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function mask(text: string, known: Known = {}): string {
  let t = text;
  const put = (v: string | undefined, tag: string) => {
    if (v && v.trim().length > 1) t = t.replace(new RegExp(esc(v.trim()), 'gi'), tag);
  };
  put(known.line1, '[ADDRESS]');
  put(known.landmark, '[LANDMARK]');
  put(known.phone, '[PHONE]');
  put(known.name, '[NAME]');
  for (const part of (known.name ?? '').split(/\s+/)) if (part.length > 2) put(part, '[NAME]');
  return t
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)*/g, '[EMAIL]') // also UPI ids
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, '[PHONE]')
    .replace(/(?<!\d)\d{3}\s?\d{3}(?!\d)/g, '[PINCODE]')
    .replace(/\d{7,}/g, '[NUMBER]');
}

export const last4 = (phone: string) => `••••••${phone.slice(-4)}`;

export function log(event: string, fields: Record<string, unknown> = {}) {
  if (process.env.LOG === 'off') return;
  const safe = mask(JSON.stringify({ ...fields, event }));
  console.log(`${new Date().toISOString()} ${safe}`);
}
