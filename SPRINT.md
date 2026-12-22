# Pania Sprint Tracker

> **Frozen as of 2026-12-22.** This file is history only. Work is now tracked in Linear, in the Pania workspace: https://linear.app/pania

Current: **Sprint 2d — Journal UX & Features**

---

## In Progress

### Sprint 2d: Journal UX & Features
- [ ] Conversational follow-up after voice selection
- [ ] Privacy Pledge page (Day One-style, plain language)
- [ ] Data export feature
- [ ] Multiple cards display on My Journals page — rethink layout
- [ ] Check on a phone that build 5 sends with a physical keyboard attached
- [ ] Rethink the conversation after "None of these speak to me" (build 4 feedback: it asks what you want, then shows very similar cards regardless of the answer)
- [ ] Redesign the "None of these speak to me" state (build 4 feedback: large empty gap between the box and the reply below it)
- [ ] Decide on a dedicated email sender (Resend) for sign-up and password reset emails before inviting outside testers
- [ ] Move builds to Apple's iOS 27 tools before April 2027 (Apple warning ITMS-90725 on build 5; uploads are refused after that date)

### Sprint 2e: Landing Page Redesign
- [ ] Confirm the departures from Figma (shortened Merton quote, three card tints, Terms/Privacy links, phone layout)
- [ ] Check the new page on a real phone at pania.world
- [ ] Confirm a newly shared pania.world link shows the new logo in its preview

## Backlog

### Sprint 3: Monetization
- [ ] Implement paid feature gating (voice counter, server-side enforcement)
- [ ] Integrate payment provider (RevenueCat for App Store / Google Play IAP)
- [ ] Build upgrade UX (interstitial, voice counter, scholarship flow)

### Sprint 3.5: Android Launch
- [ ] Expo EAS build configuration for Android
- [ ] Google Play Console setup (listing, screenshots, metadata)
- [ ] Google Play Billing products (mirror App Store via RevenueCat)
- [ ] Android-specific testing (Keystore encryption, OAuth redirects, UI)
- [ ] Play Store review and release

### Sprint 4: Push Notifications
- [ ] Daily wisdom reminders
- [ ] Journal prompts / check-in nudges
- [ ] Notification preferences and scheduling

### Sprint 5: Streak Tracking
- [ ] Track consecutive days of engagement
- [ ] Visual streak indicator in the UI
- [ ] Streak milestones / encouragement

### Sprint 6: Personalization
- [ ] Tradition preferences (favorite/prioritize certain traditions)
- [ ] Tailored wisdom based on journal history and themes
- [ ] Adaptive question depth based on user engagement

### Sprint 7: Deeper Journaling
- [ ] Extended journal sessions with follow-up questions
- [ ] Journal entry summaries and insights over time
- [ ] Reflection history and patterns

## Completed

### Sprint 0: Privacy & Security
- [x] Move Anthropic API key server-side (2026-02-14)
- [x] Client-side encryption AES-256-GCM (2026-02-14)
- [x] Anonymize entries before sending to AI (2026-02-14)
- [x] Rotate exposed API key (2026-02-14)
- [x] Add Privacy Policy and ToS links (2026-02-14)

### Sprint 1: Authentication
- [x] Google OAuth (2026-02-14)
- [x] Apple OAuth (2026-02-14)

### Sprint 2a: Performance
- [x] Haiku for classification (2026-02-14)
- [x] Reduce auth overhead (2026-02-14)
- [x] Prompt optimization (2026-02-14)
- [x] Skeleton cards + staggered reveal (2026-02-14)

### Sprint 2b: Streaming
- [x] SSE from Anthropic through Edge Function to client (2026-02-14)

### Sprint 2c: Monetization Decision
- [x] Decided on freemium with voice-based gating (2026-02-14)

### Sprint 2d: Journal UX & Features
- [x] Ship TestFlight build 5 with the physical-keyboard send button fix (2026-12-21)
- [x] Test password reset end to end from TestFlight build 4: real email, link opens the app, new password saved (2026-12-21)
- [x] Delete individual journal entries from the UI (2026-12-21)
- [x] Fix: follow-ups to initial voice card not being saved (bug) (2026-12-21)
- [x] Fix: delete button overlaps the "+" button on the last journal entry (bug) (2026-12-21)
- [x] Add `.env` to `.gitignore` (2026-12-21)
- [x] Fix: text input appears twice when a physical keyboard is attached (bug) (2026-12-21)
- [x] Timestamps on all entries (2026-12-21)
- [x] Add a "Forgot password" screen and in-app "Set new password" sheet (2026-12-21)
- [x] Show an honest "Pania couldn't respond" note with Retry when the AI fails, instead of canned replies (2026-12-21)
- [x] Fix: send button taps ignored when a physical keyboard is attached (bug) (2026-12-21)
- [x] Fix: after continuing an entry from My Journals, a message can go to an older hidden copy of the chat (bug) (2026-12-21)
- [x] Ship TestFlight build 4 with the Sonnet 5.5 switch and Sprint 2d fixes (2026-12-21)

### Sprint 2e: Landing Page Redesign
- [x] Record the Figma design source in project guidelines (2026-12-21)
- [x] Rebuild the landing page from the Layout 3 Figma design (2026-12-21)
- [x] Add motion: self-typing conversation, logo opening and scroll fades on phones (2026-12-21)
- [x] Merge the landing page redesign so it goes live on pania.world (2026-12-21)
- [x] Replace the old logo in the share preview and browser tab icon (2026-12-21)
- [x] Connect the pania.world site to GitHub so merges publish automatically (2026-12-21)
- [x] Keep the desktop description visible when a narrow window is widened (2026-12-21)
