/** All delivery dates are calendar days in IST. A "day" here is always a YYYY-MM-DD string. */
export type Slot = 'morning' | 'afternoon' | 'evening';

let clock = () => Date.now();
export const now = () => clock();
export const setClock = (f: () => number) => { clock = f; };

const DAY = 86400_000;
const istDate = () => new Date(now() + 5.5 * 3600_000);
export const today = () => istDate().toISOString().slice(0, 10);
export const istHour = () => istDate().getUTCHours();
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
export const weekday = (day: string) => new Date(day).getUTCDay(); // 0 = Sunday
export const daysAhead = (day: string) => Math.round((Date.parse(day) - Date.parse(today())) / DAY);

/** Hour (IST) after which a slot can no longer be booked for the same day. */
const CUTOFF: Record<Slot, number> = { morning: 10, afternoon: 14, evening: 18 };

export type DayProblem = 'past' | 'too_far' | 'sunday' | 'slot_over';

export function dayProblem(day: string, slot?: Slot): DayProblem | null {
  const n = daysAhead(day);
  if (n < 0) return 'past';
  if (n > 3) return 'too_far';
  if (weekday(day) === 0) return 'sunday';
  if (n === 0 && istHour() >= (slot ? CUTOFF[slot] : CUTOFF.evening)) return 'slot_over';
  return null;
}

/** Closest bookable day to the one asked for, preferring later over earlier. */
export function suggestDay(day: string, slot?: Slot): string {
  const start = Math.min(Math.max(daysAhead(day), 0), 3);
  for (const n of [start, start + 1, start + 2, start - 1, start - 2, 1, 2, 3]) {
    const d = addDays(today(), n);
    if (n >= 0 && n <= 3 && !dayProblem(d, slot)) return d;
  }
  return addDays(today(), 1);
}
