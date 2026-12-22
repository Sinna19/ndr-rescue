# NDR Rescue

Agent that messages customers whose COD delivery failed, fixes the problem in their
language, and writes the outcome to Dellivery's TMS. India AI Open, Round 2, FDE Build.

## Commands
- `npm start`: server on :3000 (`EVAL_HOOKS=1` enables `/api/eval/*`)
- `npm run typecheck`, `npm test`: both must pass before every commit
- `npm run eval`: 300 sample conversations against the in-process mock TMS
- `npm run eval:heldout`: 78 phrasings that are not in the pilot pack
- `npm run eval -- --sample 14`: with `GROQ_API_KEY` set, a small sample that fits the free quota
- `npm run eval -- --live 12`: a small sample against the real sandbox (30 requests/min)

## Map
| File | Job |
|---|---|
| `src/tms.ts` | TMS client: retries, rate limit, pagination, idempotency keys |
| `src/understand.ts` | Customer text to a structured `Understanding` (LLM + rules) |
| `src/rules.ts` | Offline multilingual parser; the only place addresses are parsed |
| `src/llm.ts` | Groq call (gpt-oss-120b). Masked text in, JSON out |
| `src/agent.ts` | Conversation policy, write-back, reminders |
| `src/replies.ts` | Every sentence the agent can say, in 4 languages |
| `src/db.ts` / `src/server.ts` | SQLite / HTTP routes |

## Rules that must not break
1. Every TMS write has an idempotency key that is saved before the call and reused on every retry.
2. At most one re-attempt per NDR. A changed mind after booking goes to a human.
3. Nothing is written until the customer confirms it (STOP is the exception: act at once).
4. The LLM never writes text a customer sees and never triggers a write. It only fills `Understanding`.
5. No phone, name, address or pincode in an LLM prompt or a log. If unsure whether text holds an address, do not send it.
6. No reply may promise a refund, discount or free delivery.
7. After STOP: one confirmation, then silence.

## Working style
- TypeScript run directly by Node 22: erasable syntax only, `.ts` import extensions.
- Prefer deleting code to adding it. No new dependency without a reason in `docs/decisions.md`.
- A bug fix starts with a failing test.
- After a feature: run `/review-change`, fix what it finds, then add a line to `docs/decisions.md` if a choice was made.
