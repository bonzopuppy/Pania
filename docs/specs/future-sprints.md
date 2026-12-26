# Sprints

## Direction: The Companion

Each stage below is a project in Linear (Pania workspace, https://linear.app/pania), where its open work is tracked.

Set by David on 2026-12-21. Pania grows from a journal that surfaces wisdom into a spiritual companion: an AI that remembers, takes initiative, and follows through over time, instead of only answering the last message.

**The principle (see CLAUDE.md):** One presence, humble, a counselor but never a guru, always pointing beyond itself.

The companion is one consistent presence that can draw on every tradition and its voices. When a person responds to one tradition more often, it guides them toward that tradition and its community.

This is the happy path: five stages, each a real product on its own, each making the next possible. The numbered sprints below are the existing plan; each stage notes which of them it absorbs. Sprint order below has not been rearranged to match yet.

### Stage 1: It listens
The conversation responds to what the person actually said. If they say none of the voices helped, the companion stays with them instead of presenting more cards. Voices become something it reaches for when the moment calls for it, not the default reply.

- Absorbs: "Conversational follow-up after voice selection" (Sprint 2d) and the two items from build 4 testing (the conversation after "None of these speak to me", and how that state looks).
- Done when: a person who rejects the first set of voices feels heard, and the next thing the companion says could only have been said to them.

### Stage 2: It remembers
The companion draws on past entries: recurring themes, what the person was carrying last month, which voices and traditions have landed before.

- Absorbs: Sprint 6 (Personalization) and Sprint 7 (Deeper Journaling), plus the Privacy Pledge page and data export from Sprint 2d, which become the promise that makes memory acceptable.
- Needs: a plain statement of what it remembers, and a way for the person to see and erase it.
- Decided by David on 2026-12-23: privacy first, the way Day One does it. What the companion remembers is stored encrypted, like entries, so Pania still cannot read it. The key is backed up to the person's own iCloud or Google account, so a lost or replaced phone does not lose the memory. Key backup is built first, before anything remembers.
- Decided by David on 2026-12-23: the companion remembers which traditions and voices have landed, plus a short note in plain sentences about what the person is carrying. The note is kept short and worded tentatively. It is not a summary of every entry.
- Decided by David on 2026-12-23: the person sees what is remembered on its own "What Pania remembers" page, reached from a row on the profile page, with a light mention in the conversation when memory is used. They can erase single lines or erase everything from that page. Turning remembering off pauses it and erases nothing.
- Decided by David on 2026-12-23: the drafted screens for a phone that cannot read old entries are approved as the design to build from.
- Decided by David on 2026-12-23: a phone that cannot read old entries shows a card on My Journals and above the conversation, not a full-screen stop. People can still talk, with a standing notice that the conversation will not be saved. "Start fresh" is a second step, and old entries are kept.
- Decided by David on 2026-12-23: the drafted "What Pania remembers" screens are approved as the design to build from (profile row, the page with remembering on, the page paused, and the mention in conversation).
- Decided by David on 2026-12-24, after trying it: no mention in the conversation when memory is used. The small line under a reply ("Drawing on what Pania remembers") is removed; the page is reached from the profile row only. This replaces the "light mention" above.
- The remembered note is rewritten as it grows so that it stays short, and is never a running list. This was Claude's recommendation; David has not ruled on it, and it is the first thing to revisit if the page feels wrong in use.
- Decided by David on 2026-12-24: the app's wording says "device", not "phone", everywhere a person reads it. The app also runs on iPads, where "phone" would be wrong, and one word that is never wrong beat naming each kind of device.
- Decided by David on 2026-12-24: the rest of the wording on the screens for a device that cannot read old entries is approved (the "couldn't check" card, the confirmation before starting fresh, and the single entry that can't be read).
- Decided by David on 2026-12-24: the note the real AI wrote about him "read well". The memory itself is done.
- Decided by David on 2026-12-24: the rest of the stage goes out in four builds, each grouped around one thing to judge on a phone, not one build per change.
  - Build 15, cleanup: the removed line in conversation, entries filed under the right day, the profile page jump, and any wording changes on the screens for a phone that cannot read old entries.
  - Build 16, the companion uses what it remembers: it learns which traditions a person prefers, shapes what it offers from their history, and adapts how deep its questions go. No new screens. Judged over about a week of real use, so it goes out early.
    - Scope decided by David on 2026-12-24:
      - The note reaches the whole conversation, not only the replies after the voices. The opening question may recognise a returning theme, once, as a question the person can wave away.
      - The note may also keep the questions and subjects a person likes to explore, and, unseen, when each line first and last came up.
      - The companion leans a little toward traditions the person has chosen before and names a saying as that tradition's. The step that shows four voices stays as it is and stays varied; replacing it is held for later.
      - The four voices are introduced in the companion's own words, following what the person just said, so they arrive in the flow of the conversation.
      - "Deeper" means closer to the person's own words. Never more questions, never a longer conversation, never interpretation. Judged inside the conversation only.
      - The What Pania remembers page says when the note was last looked over and whether anything was added (Figma: "Memory last looked over: options", option C).
      - No change to the live database.
    - Also in this build: copy a saved conversation by long press (PAN-70) and the profile page that never jumps (PAN-67).
  - Build 17, the privacy promises, built while build 16 is in use: data export, the Privacy Pledge page, the check that deleting an account removes everything, and the fix for two phones each making a key for a new account. Needs David's pledge wording and a change to the live database.
  - Build 18, the visible features: longer sessions with follow-up questions, summaries across entries over time, and reflection history and patterns. Needs Figma designs from David; option drafts are prepared while builds 16 and 17 are in progress.
- Decided by David on 2026-12-25, after using build 16: the Privacy Pledge page and data export are not priorities and come out of build 17. The work goes back to the counselor experience. "The privacy features don't actually matter if no one finds it helpful." This replaces the build 17 and build 18 plan above:
  - Build 17 is only what was already built: deleting an account removes everything, and one key per account. Nothing more is added to it.
    - Cut on 2026-12-25 with David's go-ahead, and sent to TestFlight. Because the personal greeting (PAN-73) was merged before the build was made, build 17 carries it too. The live database already had the two changes this build needs (the key marker and the delete-my-own-account action), so nothing was changed there.
    - David ran build 17 on his phone on 2026-12-25 and saw the new greeting in place, so the personal greeting (PAN-73) is closed. He also closed the three build 16 items (PAN-18, PAN-19, PAN-20): the code is shipped and he is watching how it plays out in use. Cards still arrive with no fluid lead-in; that is PAN-74, not yet built.
  - The pledge page and data export (PAN-15, PAN-16) wait in the backlog.
  - The next build is for the counselor experience. What exactly goes in it is David's to choose (PAN-72). The candidates on record: sayings arriving in the conversation whenever one fits, in place of the separate step that shows four cards, and longer conversations with follow-up questions.
  - Summaries across entries and reflection history stay held.
- Decided by David on 2026-12-25: the next build is a smarter counselor with a less fixed process. "The product is set up to do what I want. I'm asking for a smarter counselor, less fixed process." No new screens are asked for. The vision it is held to: a spiritual counselor that is not just something to talk to, but responds with wisdom from all spiritual traditions and lets the person start to see which tradition they connect to. Two changes, in this order:
  - The greeting and the prompts become personal instead of fixed, so the counselor connects with the person right away. For someone brand new it starts warm and general, with no get-to-know-you step, and becomes personal as it learns (PAN-73).
    - Decided by David on 2026-12-25: the counselor may open by bringing up something it remembers, before the person has written anything that day. This relaxes the build 16 rule for the greeting screen only. The greeting's question and the sentence starters are invitations the person can ignore, never claims to know them. Anyone with remembering paused sees the fixed greeting.
    - Built, not yet on a phone: after each conversation the counselor writes the next greeting's question and four starters from its note, kept inside the same encrypted note (no database change). Decided by David on 2026-12-25: the personal question takes the place of "What's on your mind?" under "Hi, name". Still to do: run it on a phone and read what the counselor actually writes.
  - Guidance arrives fluidly. The person is writing a journal entry and also seeking guidance, so the counselor asks questions until it understands, then offers spiritual reflection as cards from across the traditions. The person can also ask for guidance at any time. How many questions and how many cards is the counselor's judgment, not a rule. This takes in longer conversations with follow-up questions (PAN-74).
    - Decided by David on 2026-12-25: the counselor asks at most three questions before the cards, and the person asks for guidance by writing (no button for now; a button would need a Figma design).
    - Built, not yet on a phone: after each thing the person writes, the counselor either asks one more question or says back what it has heard, as a guess, and turns to the traditions. A clear first entry can go straight to the cards; a short answer or a request for guidance ends the questions. Four cards, the card design and the screen are unchanged. No database change.
    - Build 18 was cut on 2026-12-25 with David's go-ahead and sent to TestFlight. It carries this change and nothing else new. No change to the live database.
- Decided by David on 2026-12-26, after installing build 18 ("good so far", after only a few entries): improving the conversation continues here over the coming weeks, and continuously after that, while Stage 3 and the Launch project start alongside it. This stage stays open as the home for conversation tuning.
  - Still open here: David's read on build 18 (PAN-74), and summaries and reflection history (PAN-22, PAN-23), which wait on his ruling about "insights" below.
  - Longer sessions with follow-up questions (PAN-21) is closed as covered by PAN-74.
  - The Privacy Pledge page and data export (PAN-15, PAN-16) moved to Launch, step 4.
- Open, raised by Claude on 2026-12-24: "insights" and "patterns" may conflict with the principle that Pania claims no special insight into the person. David rules on this before any design. Build 18 is also about as large as the other three together and may become its own stage.
- Done when: the companion can refer accurately to something from a past entry without being asked, and the person can see and delete what it holds.

### Stage 3: It reaches out
A morning or evening rhythm, and check-ins that refer to the person's own life instead of generic reminders.

- Absorbs: Sprint 4 (Push Notifications) and Sprint 5 (Streak Tracking).
- Decided by David on 2026-12-26: this stage starts now, alongside conversation tuning in Stage 2. It holds only the counselor reaching out: notifications people can control, check-ins about their own life, a daily rhythm, and streaks. The paid plan moved to the Launch project.
- Open, raised by Claude on 2026-12-26: a streak rewards coming back to the app, which sits uneasily with "always pointing beyond itself". David asked for streak tracking, so this is a question of what form it takes, and he rules on it before the streak work starts (PAN-84).
- Done when: people open the app because the companion said something worth answering.

### Stage 4: It walks with you
Practices over days and weeks, drawn from whichever traditions fit: a suggested discipline, a follow-up, a look back at how the person has changed. By this stage the companion knows which traditions a person leans toward and can say so.

- Done when: a person completes a practice over several days and the companion reflects back what changed.

- As of 2026-12-26 this stage has no issues in Linear. They are written once Stage 3's check-ins exist, because a practice over several days depends on the counselor following up.

### Stage 5: It points outward
When someone keeps responding to one tradition, the companion guides them toward that tradition's depth and its people: readings, teachers, local or online communities.

- Most unknowns of any stage: it needs partnerships or a trusted directory. How this works is undecided.
- Done when: people find a real community through Pania.

### Launch: a real app
Set up on 2026-12-26 at David's direction: Stage 3 "really transforms this from product idea into real app". The stages describe what the counselor does. This project, which runs alongside them, holds everything else a real app needs. Four steps, in order:

1. **See what is happening.** What the service costs to run per person and in total (PAN-75), how the app is used (PAN-76), crash and error reporting (PAN-77), and long conversations getting slower and more expensive (PAN-60). Usage counts never include what a person wrote.
2. **Safe for strangers.** How Pania responds when someone writes about self-harm (PAN-63), the first conversation for someone the counselor knows nothing about (PAN-78), the bugs a stranger would hit (PAN-57, PAN-58, PAN-41, PAN-71), the checks on real devices that account deletion and one key per account work (PAN-69, PAN-65), then a small invited group of testers (PAN-79).
3. **Paid.** What the paid plan includes (PAN-80, David's decision: the free version listens and the paid one remembers and reaches out, or paid unlocks more voices), purchases (PAN-30, PAN-31, PAN-32), and a limit on use per account (PAN-81).
4. **App Store.** The listing and Apple's privacy answers (PAN-82), a support contact (PAN-83), the Privacy Pledge page (PAN-15) and data export (PAN-16).

Step 1, decided by David on 2026-12-26 (in the PAN-75 session):

- **Cost (PAN-75), built:** the server records what every AI request cost, as counts and dollars only, in Pania's own database. Three reports give the total per day, the cost of an average conversation and the cost of an average person per month. They are read in the Supabase dashboard until the private dashboard exists. When an account is deleted its cost lines stay with the link to the account removed. Details and what it does and does not reveal: `docs/specs/security.md`, "What the Service Costs to Run".
  - It takes effect only once the database change and the updated server function are put on the live service, which needs David's go-ahead each time. Build 18 is counted from that moment without a new build. Splitting cost by kind of request, and exact (not estimated) conversations, start with the next build.
  - Prices are Anthropic's published ones, held in the server function and checked on 2026-12-26. They must be updated there if Anthropic changes them or the app changes model.
- **One private dashboard for David (PAN-85), new:** a small web page, for David only, beside the landing page, showing cost, people, conversations and crashes in one place. Totals and averages only; cost per person as an anonymous spread, not names. Needs a Figma design first: David said "We'll explore Figma designs for the dashboard."
- **Usage and flow (PAN-76), decided:** counts are kept in Pania's own database, not an outside analytics service. The app notes each step of a conversation by name only. An outside service would send each person's behaviour to another company, and session replay would capture what people write.
- **Crashes (PAN-77), decided:** an outside crash-reporting service (Sentry, recommended by Claude), set up to strip all text before anything leaves the phone, with its headline numbers shown in the dashboard. Its current pricing and privacy settings are still to be checked before building.

The order of work across projects, recommended by Claude and accepted by David on 2026-12-26: Launch step 1 now, alongside conversation tuning; then Stage 3 with Launch step 2; then Launch steps 3 and 4; then Stage 4.

- Done when: a stranger can find Pania in the App Store, use it safely, and pay for it, and David can see what it costs and how it is used.

### Alongside the stages
Plumbing, not stages: Android launch (Sprint 3.5), moving builds to Apple's iOS 27 tools before April 2027, renewing the iOS signing certificate before 1 February 2027, a dedicated email sender, and the post-launch privacy enhancements.

---

## Completed

### Sprint 0: Privacy & Security (Before Launch)
- ~~Move Anthropic API key server-side (Supabase Edge Function proxy)~~ — Done
- ~~Client-side encryption for stored content (AES-256-GCM via @noble/ciphers)~~ — Done
- ~~Anonymize entries before sending to AI (strip PII before sending to Anthropic)~~ — Done
- ~~Rotate exposed Anthropic API key~~ — Done
- ~~Add Privacy Policy and Terms of Service links in the app profile screen~~ — Done

### Sprint 1: Authentication
- ~~Hook up Google OAuth (replace "Coming Soon" alert with real sign-in)~~ — Done
- ~~Hook up Apple OAuth (replace "Coming Soon" alert with real sign-in)~~ — Done

### Sprint 2a: Quick Performance Wins
~~Targeted optimizations that reduce card retrieval latency with minimal risk. Combined impact: ~40-60% perceived improvement.~~ — Done

1. ~~**Use Haiku for classification** — Switch `classifyIntent()` from Sonnet to `claude-haiku-4-5-20251001`. Simple yes/no classification doesn't need Sonnet-level reasoning. 3-5x faster, 10-12x cheaper. Lower `max_tokens` from 1024 → 64.~~ — Done
2. ~~**Reduce auth overhead** — Cache user email in `AIService` instead of calling `supabase.auth.getUser()` on every `anonymizeText()` call (~100-300ms round-trip wasted per API call). Parallelize the 3 sequential `anonymizeText()` calls in `getWisdomPassages()` with `Promise.all`.~~ — Done
3. ~~**Prompt optimization** — Lower `max_tokens` per call type (256 for clarify, 64 for classification, keep 1024 for wisdom). Add explicit length constraints to prompts ("Keep acknowledgment under 15 words"). Use JSON prefill (pre-seed assistant response with `{`) to eliminate markdown wrapping and the regex extraction step.~~ — Done
4. ~~**UX: Skeleton cards + staggered reveal** — Show 4 placeholder cards with pulsing gray shapes during loading (skeleton screens reduce perceived latency 20-30%). Stagger card appearance with 150-200ms delays. Use rotating loading messages ("Searching across traditions...", "Gathering voices...").~~ — Done

### Sprint 2b: Streaming
~~Higher-impact change that transforms the loading experience.~~ — Done

5. ~~**Streaming responses** — Stream from Anthropic → Edge Function (SSE passthrough) → client (`expo/fetch` or `react-native-sse`). Time-to-first-token drops from 2-5s to ~200-500ms. For JSON responses, accumulate chunks then parse on stream complete. Requires Edge Function changes to pipe SSE and client-side stream consumer.~~ — Done

### Sprint 2c: Future Performance Enhancements
Optimizations to revisit when the app scales or prompts evolve.

7. **Prompt caching** — Anthropic's cache requires 1024+ tokens for Sonnet. Current system prompts are ~200-300 tokens — too small. Becomes viable if we add few-shot examples or richer tradition descriptions to improve quality AND cross the threshold. Cache hits reduce latency up to 85% and cost up to 90% for the cached portion. 5-minute TTL, refreshed on use.
8. **Structured outputs** — Anthropic's structured output mode guarantees valid JSON schema compliance. Eliminates regex extraction and parsing failures. Slight first-request overhead (100-300ms for schema compilation, cached 24h). Particularly valuable combined with streaming.
9. **Edge Function warm-up** — Supabase cold starts are already fast (~42ms avg, P99 <500ms). Cron ping every 4 minutes to keep isolates warm. Only matters for first request after long inactivity — diminishing returns for active users.

### Sprint 2d: Journal UX & Features
- Delete individual journal entries from the UI
- Conversational follow-up after voice selection (retrieve only initial 4 voice cards, one card per reflection; after selection, allow the user to chat with the AI using guided prompts and parameters instead of retrieving additional cards)
- Day One-style Privacy Pledge page (plain language, not legalese — "your entries are yours, we can't read them, we don't sell data, AI doesn't train on your data, delete means delete")
- Data export feature (let users export all their data regardless of subscription status)

### Sprint 3: Monetization — [Full Spec](monetization.md)
- ~~Decide on paywall model (freemium vs straight subscription)~~ — Done (freemium with voice-based gating)
- Implement paid feature gating (voice counter, server-side enforcement)
- Integrate payment provider (App Store / Google Play IAP via RevenueCat)
- Build upgrade UX (interstitial, voice counter, scholarship flow)

### Sprint 3.5: Android Launch
- Expo EAS build configuration for Android
- Google Play Console setup (listing, screenshots, metadata)
- Google Play Billing products (mirror App Store products via RevenueCat)
- Android-specific testing (Keystore encryption, OAuth redirects, UI differences)
- Play Store review and release

### Sprint 4: Push Notifications
- Daily wisdom reminders
- Journal prompts / check-in nudges
- Notification preferences and scheduling

### Sprint 5: Streak Tracking
- Track consecutive days of engagement
- Visual streak indicator in the UI
- Streak milestones / encouragement

### Sprint 6: Personalization
- Tradition preferences (favorite/prioritize certain traditions)
- Tailored wisdom based on journal history and themes
- Adaptive question depth based on user engagement

### Sprint 7: Deeper Journaling
- Extended journal sessions with follow-up questions
- Journal entry summaries and insights over time
- Reflection history and patterns

## Parking Lot
Ideas deferred — may revisit if needed.

- **Speculative prefetching** — Start generating wisdom cards (with empty clarification) while user reads/answers the clarifying question. If the clarification aligns with the initial input, skip the second wait entirely. Discard and re-fetch if the user's clarification significantly changes direction. ~30-50% reduction on second API call. *Deferred: risk of wasted API calls and added state complexity.*

## Post-Launch: Privacy Enhancements
- Cloud encryption key backup (iCloud Keychain sync for iOS, Google encrypted backup for Android)
- Zero Data Retention agreement with Anthropic (eliminates even the 30-day API log window)
- Biometric / passcode app lock
- On-device AI for sensitive classification tasks (reduce content sent to Anthropic)
- Switch OAuth from implicit flow to PKCE (Proof Key for Code Exchange) for defense-in-depth
- Third-party security audit
