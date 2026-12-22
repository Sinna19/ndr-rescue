# NDR Rescue

An agent that messages customers after a failed cash-on-delivery attempt, fixes the problem in English, Hinglish, Hindi or Tamil, and writes the result to Dellivery's transport system (TMS). Built for India AI Open, Round 2, Forward Deployed Engineer · Build.

**Live:** https://ndr-rescue-34818309.indonesiacentral.cloudapp.azure.com · [Discovery note](docs/discovery.md) · [Decisions](docs/decisions.md)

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

Tested on 22 December against a mock TMS that fails 10% of calls and loses 20% of write responses:

| Set | Rules only | With gpt-oss-120b | Read it as |
|---|---|---|---|
| 24 unseen phrasings, first run | 16/24 | **24/24** | The fairest comparison: neither was tuned on them |
| 54 earlier phrasings, first run | 50/54 | 52/54 | Both now pass all 54 after fixes, so this set is no longer unseen |
| 300 pilot conversations | 300/300 | 14/14 on a sample | Not independent: the rules were written after reading these |

We wrote both unseen sets ourselves, so real customers will score lower. After these runs one line about "after office" was added to the prompt; rerun both sets with a key to confirm.

**Cost:** about ₹0.03 per message read, and ₹0.06 per booked re-attempt on the 14-case sample (list price, ₹90 to the dollar, AI only).

**Quota:** this runs on Groq's free plan, 100 calls a day per model. Clear messages skip the AI, which saves about a quarter of the calls. When gpt-oss-120b runs out, gpt-oss-20b takes over (23/24 on the unseen set), then the rules. A real pilot needs a paid plan.

## Test hooks
Set `EVAL_HOOKS=1`.
- `POST /api/eval/conversations` with `{"awb","tms_api_key"}`
- `POST /api/eval/conversations/{id}/messages` with `{"text"}`

A reply can take up to a minute if the TMS key has used its 30 requests.

## Deploy
**Azure:** open [Cloud Shell](https://shell.azure.com) in Bash and run the line below. It creates one small VM with HTTPS and asks for the Groq key.
```bash
curl -fsSL https://raw.githubusercontent.com/Sinna19/ndr-rescue/main/deploy/azure.sh -o azure.sh && bash azure.sh
```
We use a VM, not App Service, because App Service keeps files on a network drive, where SQLite is prone to locking errors.

To install the latest `main` on that server, from Cloud Shell:
```bash
az vm run-command invoke -g ndr-rescue -n ndr-rescue --command-id RunShellScript --scripts "curl -fsSL https://raw.githubusercontent.com/Sinna19/ndr-rescue/main/deploy/update.sh | bash" --query "value[0].message" -o tsv
```

**Elsewhere:** Any host that builds a `Dockerfile` works. It needs port 3000, a disk mounted at `/data`, the variables in `.env.example`, and a health check on `/healthz`. The server used about 105 MB of memory at its peak with 45 seconds of live outreach. `render.yaml` sets this up on Render's paid plan. Keep the disk: without it a restart forgets the chats. Run one instance only. Set `CONSOLE_PASSWORD` unless you want the console open.

## Known limits
- The chat is a web page, not real WhatsApp.
- After a booking, changes go to a person.
- No quiet hours yet.
- The live demo stops after messaging 60 seeded customers, because they can never reply.
- Eval chats do not survive a restart, because their TMS key is kept only in memory.
