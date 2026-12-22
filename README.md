# NDR Rescue

An agent that messages customers after a failed cash-on-delivery attempt, fixes the problem in English, Hinglish, Hindi or Tamil, and writes the result to Dellivery's transport system (TMS). Built for India AI Open, Round 2, Forward Deployed Engineer · Build.

**Live:** _add your link_ · [Discovery note](docs/discovery.md) · [Decisions](docs/decisions.md)

## Try it
Open the console, choose a failure reason and language, and press **Start a test chat**. The customer's chat opens in a new tab and the conversation appears on the desk. **Simulate no reply** runs the reminder and hand-over steps without waiting.

## How it works
```
TMS ──poll + webhook──▶ NDR queue ──▶ Agent ──▶ Web chat (customer)
 ▲                                     │  ▲
 │                          understand │  │ fixed replies, 4 languages
 │                 local rules + LLM (masked text)
 │                                     ▼
 └── same key on every retry ── saved writes ──▶ Ops console: takeover, timeline, metrics
```
The LLM (gpt-oss-120b on Groq) reads messages. Plain code decides and writes. Nothing reaches the TMS until the customer confirms it.

| Requirement | Where |
|---|---|
| M1 Discovery | `docs/discovery.md` |
| M2 TMS client | `src/tms.ts`, `test/tms.test.ts` |
| M3 Conversation agent | `src/agent.ts`, `src/understand.ts`, `src/replies.ts` |
| M4 Write-back and timeline | `perform` and `settle` in `src/agent.ts`; timeline in the console |
| M5 Ops console | `public/console.html` |
| M6 Safety | `src/pii.ts`, `mayUseLlm` in `src/understand.ts`, `test/agent.test.ts` |
| G1 Evals and cost | `eval/`, "AI cost per rescue" in the console |
| G2 Brand config | `config/brands.json` |
| Bonus | Pincode serviceability check; replies in Hindi and Tamil script |

## Run it
Needs Node 22.18 or newer.
```bash
npm install
cp .env.example .env
node --env-file=.env src/server.ts
```
Open http://localhost:3000. It works without a Groq key, using the built-in rules.

## Test it
```bash
npm test
npm run eval
npm run eval:heldout
```

Results with the **rules only** (no LLM), against a mock TMS that fails 10% of calls and loses 20% of write responses:

| Set | Score | Read it as |
|---|---|---|
| 300 pilot conversations | 300/300 | Not independent: the rules were written after reading these |
| 54 new phrasings | 50/54 on the first run, 54/54 after fixes | The first-run score is the fairer one |

Results with the LLM switched on: _run `npm run eval` with a key and add them here_.

## Test hooks
Set `EVAL_HOOKS=1`.
- `POST /api/eval/conversations` with `{"awb","tms_api_key"}`
- `POST /api/eval/conversations/{id}/messages` with `{"text"}`

A reply can take up to a minute if the TMS key has used its 30 requests.

## Deploy
`render.yaml` and the `Dockerfile` are ready for Render. Keep the disk: without it a restart forgets the chats. Run one instance only. Set `CONSOLE_PASSWORD` unless you want the console open.

## Known limits
- The chat is a web page, not real WhatsApp.
- After a booking, changes go to a person.
- No quiet hours yet.
- Eval chats do not survive a restart, because their TMS key is kept only in memory.
