# Pania Security & Privacy

## Our Principle

Your journal is yours. We can't read it, we don't sell it, and AI doesn't train on it.

---

## What We've Done (Sprint 0)

### API Key Protection
- The Anthropic API key **never touches the client**. It lives as a secret on our Supabase Edge Function (`claude-proxy`), which acts as a secure proxy between the app and Claude.
- Only authenticated users can make AI calls — the edge function verifies the user's JWT before forwarding anything to Anthropic.
- The `@anthropic-ai/sdk` package was removed from the client bundle entirely.

### Client-Side Encryption (AES-256-GCM)
- Sensitive journal fields (`user_input`, `clarification`, `notes`, `conversation_data`) are **encrypted on the device before they ever leave it**.
- We use AES-256-GCM via `@noble/ciphers` (audited by Trail of Bits, zero native dependencies).
- On iPhone, each account has its own encryption key, kept in the person's own iCloud Keychain (PAN-48, 2026-12-23). Apple syncs it, end-to-end encrypted, to their other Apple devices, so a new or restored iPhone signed in to the same Apple account can read existing entries. We never see it. With iCloud Keychain turned off, the key stays on that one phone.
- On Android and web the key is still generated per device (Android Keystore via `expo-secure-store`, or browser storage) and is not backed up yet.
- The app never makes a new key for an account that already has one. It reports that state instead (`key-missing`) and saves nothing until the key is there. A card on My Journals and a standing notice above the conversation explain this to the person (PAN-64).
- **How the app knows an account already has a key (PAN-65, 2026-12-25).** Any one of three things on the server is enough: the account's *key marker* (below), an encrypted journal entry, or an encrypted "what Pania remembers" note. Before this, only journal entries were looked at, so an account with a remembered note but no entries looked brand new on a second phone. If none of the three is found but any of them could not be checked (offline, server error), the app makes nothing and tries again later.
- **The key marker (PAN-65, 2026-12-25): one account, one key, even with two phones.** The `account_key_marker` table holds one row per account: a short fixed test phrase encrypted on the phone with the account's key. It is never the key, it says nothing about the person, and we cannot open it. The database lets the row be written once and never changed or removed (it goes only when the account goes). A phone about to make a brand-new key writes the marker *first* and keeps the key only if the database says the marker is its own. If two phones sign in to a new account at the same moment, the database accepts one marker and refuses the other; the refused phone keeps nothing, shows the "this phone has no key" state, and becomes ready by itself when iCloud Keychain delivers the first phone's key. A phone that finds a marker and has no key waits in the same way.
- **Accounts from before the marker** get one in the background, once, from the first phone that holds the account's original key. This is best effort: if it fails it is tried again the next time the app starts, and it never blocks or changes anything for the person. A "start fresh" key never writes the marker.
- **Known limits of the marker.**
  - *Marker written, key not kept.* If the app is killed in the instant between writing the marker and saving the key, or the keychain refuses the key, the account has a marker that no phone holds the key for. Every phone then shows "this phone has no key", and the way out is "Start fresh on this phone". No writing can be lost this way, because it can only happen to an account with nothing encrypted yet. (A dropped connection is covered: the phone reads the marker back, and if its own key opens it, it knows the write was its own and keeps the key.)
  - *Phones that already made different keys.* If two phones each made a key for the same account before the marker existed, nothing changes for either of them: each keeps working with its own key, as before. The phone whose key is not the one in the marker now records that fact (a log line, and a status the app can read); there is no screen for it yet.
  - *Older versions of the app* (build 16 and earlier) neither read nor write markers, so a phone still on an old version can make a second key exactly as before. The protection is complete only when every phone signed in to the account runs a version with the marker.
  - *Android and web* keep one key per device and do not use the marker.
- The one exception to "never makes a new key" is "Start fresh on this phone", which the person chooses and confirms after being told their earlier entries cannot be opened (PAN-64, 2026-12-23). It makes an additional key for the account under a new name of its own. It never replaces or removes the original key, never touches the key marker, and it deletes nothing on the server: earlier entries stay stored and show as "can't be shown on this phone". If the original key later arrives from iCloud Keychain, the phone holds both and can read everything. Each start-fresh key has its own name because iCloud Keychain keeps only one value per name and would silently drop the other.
- Even with full database access, journal content is unreadable — it's base64 ciphertext in Supabase.
- Public/non-personal fields (tradition, thinker, passage text, source, context, reflection question) are **not encrypted** — these are published wisdom, not user data.

### What Pania Remembers (PAN-17, 2026-12-23; widened for build 16, 2026-12-24)
- **What is kept:** a short note, six lines at most, in plain tentative sentences about what the person seems to be carrying. It is rewritten after a conversation so that it stays short; it is not a summary of every entry. Since build 16 the note may also keep the questions and subjects a person likes to explore, in the same tentative wording and under the same exclusions. Alongside it, a record of any lines the person removed, kept only so those lines are not written again.
- **Hidden dates (build 16):** inside the same encrypted value, each line also carries when it first and last came up, and the note carries when it was last looked over and whether that added anything. The dates of the lines are never shown on the page and are never given to the AI as dates: the companion's replies are told only roughly how long ago ("a few weeks ago"). The page shows one small line saying when the note was last looked over. Nothing about how a person uses the app (how much they write, how often they come) is kept in the note. (The cost log, described under "What the Service Costs to Run" below, is separate, and does show when an account used the AI and roughly how much.)
- **Where it is kept:** in one row per person in the `companion_memory` table, as a single encrypted value. It is encrypted on the device before it leaves it, with the same key and method as journal entries (AES-256-GCM, the key in the person's own iCloud Keychain). We cannot read it. A new phone that has the key gets it back.
- **What the server can read in that row:** whose row it is, whether remembering is on or paused, and when the row was made and last changed. Nothing else.
- **Traditions and voices that have landed are not stored at all.** The app works them out on the device from the voice the person chose in each saved entry (the `tradition` and `thinker` fields, which were already stored readable).
- **Who sees the note in the clear:** the person, on the "What Pania remembers" page; and the AI, for the length of a request. Since build 16 that is at three points in a conversation, when remembering is on, plus the revision afterwards: (1) the opening acknowledgment and question, which gets the note lines only; (2) the step that chooses the four voices, which gets the note lines only, as background; (3) each of the companion's own replies, which gets the note lines, roughly how long ago each came up, and the lines about traditions chosen before; and (4) when the note is revised after a conversation (the old note, the removed lines and that conversation are sent). Before build 16 only (3) and (4) happened. All four go through `claude-proxy`, which stores none of the text (since PAN-75 it records only what each request cost, see below), and through the same scrubbing of names, emails and numbers as everything else. The AI is told to leave out health details, anything about a crisis, names and places, and anything the person did not say themselves. That is an instruction to the AI, not a guarantee: the person can read every line and remove any of it.
- **Paused** means nothing new is written and nothing is given to the AI at any of those points: the conversation runs on exactly the instructions it has with no memory. Nothing is erased.
- **Remove a line** takes it out and records it so it is not written again. **Erase everything** removes the note, its hidden dates, the record of when it was last looked over, and the record of removed lines; only the time of the erase is left. Neither touches journal entries.
- **A phone without the journal key** neither reads, uses nor writes what is remembered, and the page says "Can't be shown on this phone". What it cannot open, it never overwrites.
- **Deleting the account** deletes the row, and the row is also tied to the account in the database so it cannot outlive it.
- **Default:** remembering is on unless the person pauses it.

### What the Service Costs to Run (PAN-75, 2026-12-26)
- **Why it exists:** every request to the AI is billed. To set a price for the paid plan and a fair limit on free use, we need to know what a conversation and a person cost. Decided by David on 2026-12-26.
- **What is recorded:** one line per AI request, written by `claude-proxy` into the `ai_usage` table: which account asked, when, which AI model answered, how many tokens (pieces of text) went in and came out as counts, the cost in US dollars at Anthropic's published prices, and whether the reply finished. From the build after 18, also one fixed word for what the request was for (`opening`, `voices`, `reply` or `note`) and a random number the app makes up for each conversation.
- **What is never recorded:** anything a person wrote, anything the counselor said, the remembered note, or the id of a journal entry. The server reads the counts off the reply as it passes and keeps nothing else. The two labels cannot carry text: the server drops anything that is not one of the fixed words or a random id, and the database refuses it as well. Automated tests check that neither the person's words nor the AI's can reach a row.
- **What it does reveal, said plainly:** that an account used the AI at a given time, and roughly how much text was involved. It is a record of activity, not of content. Because a line has an account and a time, someone with full database access could line it up with the time an encrypted journal entry was saved; they would learn that the entry involved so many requests, and still nothing of what it says.
- **Who can see it:** nobody through the app. The table and its reports are closed to both signed-out and signed-in people; a person cannot read even their own lines. Only the server function writes to it, with a key that never leaves the server, and only the project owner reads it (in the Supabase dashboard today; a private dashboard for David is planned, PAN-85).
- **Deleting the account** removes the link between the account and its cost lines but keeps the lines, so the totals stay right (decided by David on 2026-12-26). What is left says only that some request cost so much on a given day.
- **If the cost log cannot be written,** the reply is unaffected. Recording happens after the reply is on its way and a failure is logged without content.
- **App Store privacy answers (PAN-82)** will need to count this as usage data linked to the account.

### PII Scrubbing Before AI
- Before any text is sent to Anthropic, we strip:
  - Email addresses
  - Phone numbers (US + international)
  - SSNs, credit card numbers, UUIDs
  - The user's known name and email (from their profile/auth)
- Claude never sees who you are — only what you're reflecting on.

### Account Deletion
- "Delete account" asks our server first. One server action (PAN-69) removes the person's sign-in and, with it, their profile (name and email), journal entries, what Pania remembers, the key marker and their tradition preferences. It is all-or-nothing: either everything goes or nothing does. It can only ever act on the account of the person who is signed in.
- If the server cannot be reached or reports a problem, nothing is removed, on the server or on the phone. The encryption key is kept, the person stays signed in, and the app says the deletion failed so they can try again. (Deleting the key first would leave entries on the server that nobody could ever open.)
- Only after the server confirms does the app remove the encryption key, including the copy in iCloud Keychain on iPhone and any "start fresh" keys, then forget the sign-in on the phone and clear the stored user id, name and onboarding flags.
- If one of those clean-up steps on the phone fails after the server has confirmed, the account is still deleted and the app says so. The failure is logged. A key left behind this way opens nothing, because the entries it protected are gone.
- Not yet tried on a real iPhone (as of 2026-12-25); the ordering is covered by automated tests.

---

## What's Left To Do

### Near-Term
- ~~**Rotate the Anthropic API key**~~ — Done. Old exposed key revoked, new key set via Supabase secrets only.
- **Cloud encryption key backup** — iPhone done in code (PAN-48, iCloud Keychain); still to be proven on real iPhones and still needs the "this phone cannot read your entries" screen. Android (Google encrypted backup) waits for the Android launch, so on Android key loss is still data loss.
- **Companion memory (decided 2026-12-23; built in PAN-17, see "What Pania Remembers" above)** — when the companion starts remembering (Stage 2), what it remembers is encrypted on the device like journal entries, so we still cannot read it. The key is backed up to the person's own iCloud or Google account, never to us. Key backup ships before any memory feature. Moving between iPhone and Android would need a recovery phrase; that is deferred.
- **What the person controls (decided 2026-12-23)** — what the companion remembers is shown to the person in the app. They can erase single lines or erase everything. Turning remembering off pauses it: nothing new is added and nothing is used in conversation, but nothing is erased until the person erases it.
- **A phone without the key (decided 2026-12-23)** — the app never makes a replacement key by itself. It says plainly that earlier entries cannot be shown on this phone and that a conversation held in that state is not saved. Starting fresh with a new key happens only when the person chooses it, and the old entries are kept.
- **Privacy Pledge page** — Day One-style plain language page in the app: "your entries are yours, we can't read them, we don't sell data, AI doesn't train on your data, delete means delete."
- **Data export** — let users export all their data regardless of subscription status.
- **Handle unauthenticated AI calls gracefully** — AI now requires auth. Show a signup prompt instead of a cryptic error when logged-out users try to chat.

### Post-Launch
- **Zero Data Retention agreement with Anthropic** — eliminates even the 30-day API log window.
- **Biometric / passcode app lock** — extra layer before the app opens.
- **On-device AI for sensitive classification** — reduce what gets sent to Anthropic at all.
- **Third-party security audit** — independent verification of our encryption and data handling.

---

## Talking Points

**"Can you read my journal?"**
No. Journal entries are encrypted on your device before they're stored. We don't have the key.

**"Does AI train on my data?"**
No. We use Anthropic's API which has a zero-retention policy for API usage. We're also pursuing a formal Zero Data Retention agreement. On top of that, we scrub personal information before anything reaches AI.

**"What happens if I delete my account?"**
Everything goes — your entries, your profile, and your encryption key. Encrypted data becomes permanently unrecoverable.

**"What if someone hacks your database?"**
They'd see encrypted gibberish for all personal content. The encryption keys live on users' devices, not on our servers.

**"What data does the AI see?"**
The emotional content of what you share — but not who you are. We strip names, emails, phone numbers, and other identifiers before sending anything to Claude.

**"What about my encryption key — what if I lose my phone?"**
On iPhone, your key is kept in your own iCloud Keychain, so a new iPhone signed in to your Apple account can read your entries. We still never hold it. If iCloud Keychain is turned off, the key lives on that phone only, and losing the phone means losing access to the entries. Android backup is planned for the Android launch.
