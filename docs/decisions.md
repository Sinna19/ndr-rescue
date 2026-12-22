# Decisions

Each one: what we chose, why, and what it costs us.

1. **The AI reads, code decides, fixed text replies.** The LLM turns a message into a form (intents, day, slot). `agent.ts` decides what to do and `replies.ts` holds every sentence. So the agent cannot invent a discount or be talked into a write. Cost: replies are less chatty than free-form AI.
2. **Addresses never go to the AI.** Legal's rule. `rules.ts` reads them locally, and anything that might be an address is held back. Cost: unusual addresses need an extra question.
3. **Rules as a fallback, not only AI.** If the LLM is slow, down, out of quota or has no key, the same agent runs on the rules. Cost: two paths to maintain; the evals can run on both.
4. **One idempotency key per NDR for a re-attempt.** The TMS accepts a second booking under a new key, so a fresh key per try would double-book. Cost: a customer who changes their mind after booking waits for a person.
5. **Save the write before sending it.** If the server dies mid-call, the retry job finishes it with the same key.
6. **Check shipment status before booking.** The desk may have acted meanwhile. Cost: one more request out of 30 a minute.
7. **Always confirm, with weekday and date.** "Kal" can mean yesterday or tomorrow. Cost: one extra message.
8. **Rate limit is split.** Background work may use 16 of the 30 requests, so a customer never waits behind a 40-page sweep. Cost: a full sweep takes about 2 to 3 minutes.
9. **Polling is the source of truth; the webhook is a head start.** Karan said it drops events. We also re-read the NDR instead of trusting the webhook body.
10. **STOP blocks the phone number, except in tests.** The sandbox gives test NDRs the same phone number, so one test's STOP would silence the rest. Eval chats rely on the TMS flag for that shipment.
11. **SQLite and one process.** 2,000 NDRs do not need more, and it is easy to run and explain. Cost: to run several servers, the database and per-shipment locks must move to Postgres.
12. **Node runs TypeScript directly.** No build step. One runtime package: zod.
13. **"Rescued" means a re-attempt is booked.** An address fix without a day is shown separately, so the number is not flattering. The console shows rescues as a share of everyone contacted and of those who replied.
14. **gpt-oss-120b on Groq.** Fast, cheap, and its strict mode can only return our form. We call it with `fetch`, so no SDK. Cost: the free plan allows 100 calls a day; we wait once for up to 10 seconds, and past that the rules answer.
15. **The AI leads, but the rules win on date words.** On 24 unseen phrasings the AI got 24 and the rules 16. But the AI once read "parso" (the day after tomorrow) as tomorrow, and it does not know today's date, so it missed "24th evening". The rules are exact on both.
16. **Built to live on a free AI quota.** A short message with a clear day and time ("kal shaam ko bhej do") is read by the rules alone. When gpt-oss-120b is out of quota, gpt-oss-20b takes over, then the rules. We also tried qwen3.8-27b as a spare: it scored 22/24, but it turned a question about online payment into a delivery booking, so we left it out. A miss that asks again is fine; a miss that invents a booking is not.

## Bugs found while building
- Hindi *main* ("I") was read as "Main Road", so "main ghar pe nahi tha" became an address.
- "koi landmark nahi hai" (no landmark) was saved as a landmark called "nahi".
- "12/4 MG Road" was read as 12 April.
- "haan bhej do" after "shall I send it back?" was taken as "deliver it".

- The AI read "I told you I didn't order it" as "no", so the return was not booked.
- "Office se aane ke baad" (after office) was read as afternoon, not evening. Found by reading a live chat; every score was perfect at the time.
- "Take me off this list" was not treated as STOP when the AI was off.

Bugs two to four came from the held-out set, not from the 300 samples, which passed first time.
