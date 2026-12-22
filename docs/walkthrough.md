# Walkthrough prep

Read `CLAUDE.md`, then follow one message through the code: `server.ts` → `agent.ts` `receive` → `understand.ts` → `agent.ts` `respond`, `merge`, `ask` → "yes" → `execute`, `queue`, `perform` → `tms.ts` `call`.

## Role-play: a wrong reschedule, to Ritu
Say what happened, the effect, what is fixed, and what you need. Do not start with technology.

> "Ritu, one customer was booked for Thursday but wanted Friday. The courier made one wasted trip. I have the full timeline: we asked, they replied 'parso', we showed 'Thursday 24 Dec', and they said yes. So the booking matched what they confirmed, but the message was easy to skim. I have asked the desk to correct it today. I am checking every booking from this week for the same pattern and will send you the count by 5 pm. It was not a double booking; the system allows only one per failed delivery."

Look at the timeline before you speak. If the agent was wrong, say so plainly.

## Scoping trade-offs
- Web chat, not real WhatsApp: approval time, same flow.
- Changes after booking go to a person: slower for a few customers, no courier penalties.
- Address reading is done by our code, not AI: legal's rule beats convenience.
- Skipped voice calls to make write-backs reliable, because a double booking hurts Dellivery more than a missed call.

## Week 1 of a real rollout
Two brands, with similar brands as a comparison. Check daily:
1. Double bookings and messages after STOP: must be zero.
2. Share reached within 30 minutes, and share who reply.
3. Of the re-attempts we booked, how many were delivered? This is the number that matters.
4. A person reads 50 chats a day and marks wrong outcomes, by language.
5. Share handed to the desk, and why.

## Questions to expect
- **What if the TMS saves the write but we never hear back?** Same key on every retry; the TMS returns the first result. If all retries fail, the saved write is retried later.
- **What if the customer sends "yes" twice?** Messages for a shipment run one at a time, and the second "yes" has nothing left to confirm.
- **How good is it?** On 24 phrasings neither had seen, the AI got 24 and the rules alone got 16. Do not lead with 300/300: the rules were written after reading those samples. Say that 24 is a small set and that you wrote it with AI help.
- **Why not let the AI do everything?** It once read "parso" as tomorrow. Dates are exact, so code checks them, and the customer confirms the weekday and date.
- **Where did AI help building it?** Claude Code wrote most of the code. Be ready to say what you checked, changed and decided. Be honest about this.
- **What happens when the AI quota runs out?** Clear messages never use the AI. Then a second model, then the rules. The customer always gets an answer.
- **What is weak?** Unusual addresses, no quiet hours, one server, and rescue counts are bookings until delivery data arrives.
