# Discovery note: NDR rescue pilot

**Client:** Dellivery, last-mile operations. **Sources:** client brief, kick-off call, 2,000 NDR events, 300 sample conversations, and testing the TMS sandbox.

## The problem
About 18% of COD orders fail on the first attempt. A 40-person desk calls customers from a spreadsheet and reaches about 35% of them, usually after the courier has already marked the parcel for return. Each return costs the brand ₹150 to ₹200.

## Users
| Who | What they need |
|---|---|
| Customer | Fix the delivery in one short chat, in their own language |
| NDR desk (Fatima) | See every chat, step in, and stop making routine calls |
| Ops head (Ritu) | Fewer returns, no double bookings, a cost per rescue she can defend |
| TMS engineer (Karan) | A client that respects 30 requests a minute and never repeats a write |
| Legal | No customer phone or address in third-party AI logs; STOP means stop |

## Today, and with the pilot
**Today:** delivery fails → row in a spreadsheet → someone calls, often a day late → 65% are not reached → return.
**Pilot:** delivery fails → chat within 30 minutes → customer confirms a fix → written to the TMS → courier sees it on the next run. The desk handles only what the agent cannot.

## What the data says
| Failure reason | Share of 2,000 | What usually fixes it |
|---|---|---|
| Not reachable | 38% | New slot |
| Address issue | 23% | House number, landmark, correct pincode |
| Asked for later | 14% | New slot |
| Refused or "not ordered" | 13% | Confirm the return, or a new slot |
| Cash not ready | 12% | Switch to online payment |

- 51% are already on attempt 2, so the first message often decides the parcel.
- 31% have no preferred language. The agent opens in English and switches on the first reply.
- 11 of the 55 sample address fixes first give a wrong pincode, so it is checked before anything is written.

**Found by testing the TMS:** a second reschedule with a *different* idempotency key is accepted. The key alone does not prevent double booking; one key per NDR, plus a status check before booking, does. Some real pincodes, such as 560001, are not served.

## Success metrics
| Metric | Today | 4-week target | How it is measured |
|---|---|---|---|
| RTO rate on pilot brands | 31% | below 24% | TMS final status, against brands not in the pilot |
| Re-attempt success | not given | above 70% | Delivered ÷ re-attempts booked by the agent |
| Median time to resolve | not given | under 2 hours | First message to outcome |
| Reached within 30 minutes | not given | 90% (our proposal) | Failed attempt to first message |
| Cost per rescue | not given | under ₹10 | AI cost ÷ re-attempts booked; channel fees must be added |

**Guardrails, target zero:** double bookings, messages after STOP, promises of money.

A booked re-attempt is not yet a saved parcel. The console counts bookings; only delivery data from the TMS can prove the first two metrics.

## Scope
**In:** the five failure reasons; four languages; new slot, address, online payment, return; one reminder; opt-out; ops console with takeover; per-brand tone and allowed actions.

**Out, and why:**
- *Real WhatsApp Business:* template approval takes longer than five days. The web chat uses the same message flow.
- *Voice calls:* text covers the pilot; add calls once we know how many people never reply.
- *Changing a booking automatically:* the TMS cannot cancel a slot safely, so a person does it.
- *Discounts or refunds:* ruled out by the client.

## Risks
| Risk | What we do |
|---|---|
| TMS loses the response to a write that worked | Save the write first, retry with the same key, check status before booking |
| Agent misreads a customer | Nothing is written until they confirm a summary with the weekday and date |
| Addresses leak to the AI provider | Addresses are read by our own code; messages that may hold one are never sent |
| Customers think it is a scam | Names the brand and item, says it is automated, never asks for an OTP |
| Messages at night | **Open question for Ritu:** quiet hours are not set |
| Opt-out is per shipment in the TMS | We also block the phone number; **ask Karan** for a customer-level flag |
