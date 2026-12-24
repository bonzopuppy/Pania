# Running Pania in development, safely

A development build of Pania must never sign in to, read from or save to the
live service by accident. On 2026-12-23 that happened twice while testing in
the iPhone simulator, and two test accounts were created on the live service
(since deleted). This page is how to avoid it (PAN-68).

## The short version

1. Start a database on your own computer: `supabase start`
2. Copy `.env.example` to `.env.local` and paste in the local key.
3. Start the app's bundler on a port of its own: `npx expo start --port 8082 --clear`
4. Check the two `[Pania dev]` lines in the log before you sign in.

## What the app now does for you

Every development build checks which backend it was built to talk to before it
does anything else.

- **Pointed at the live service:** it stops with an error screen that says so.
  Nothing is sent.
- **No backend set at all:** it stops and points you here.
- **Pointed at a local database:** it starts, and logs
  `[Pania dev] Backend: local database at http://127.0.0.1:56321`.

Release builds (TestFlight, the App Store, the EAS `production` and `preview`
profiles) skip this check entirely and behave as they always have.

## One-time setup: a local database

You need Docker Desktop running and the Supabase command-line tool installed.

From the project folder:

```bash
supabase start
```

The first run downloads the database and takes a few minutes. It builds the
tables the app needs from `supabase/migrations`. When it finishes, print the
local settings:

```bash
supabase status -o env
```

Then:

```bash
cp .env.example .env.local
```

Open `.env.local` and paste the `ANON_KEY` value from the status output after
`EXPO_PUBLIC_SUPABASE_ANON_KEY=`. That key only works on your computer.

Things worth knowing:

- **`.env.local` wins over `.env`.** If the folder also has a `.env` holding the
  live address, `.env.local` takes over. Neither file is ever committed.
- **Every worktree needs its own `.env.local`.** Worktrees do not share these
  files. Copy `.env.local` from a folder that has one. Do not copy a `.env`
  that holds the live address.
- **Pania's local database uses ports 563xx**, not Supabase's usual 543xx. Other
  projects on the same computer use the usual ones, and a build pointed at
  `127.0.0.1:54321` would be talking to somebody else's database.
- **Sign-up works straight away** locally; no confirmation email is needed.
- **The companion's replies need one more step.** They go through a small
  server function that needs an Anthropic key. Without it, accounts and journal
  saving work locally but AI replies fail. To turn them on, put
  `ANTHROPIC_API_KEY=...` in `supabase/functions/.env` (never committed) and run
  `supabase functions serve` in a second terminal. (As of PAN-68 this step has
  not been tried end to end.)
- The simulator reaches your computer at `127.0.0.1`. A real phone does not;
  use your computer's network address instead, for example
  `http://192.168.1.20:56321`.

To stop the database: `supabase stop`. To wipe it and start clean:
`supabase db reset`.

## One bundler per worktree

"Metro" is the program that hands the app its JavaScript while you develop. A
simulator build asks for its JavaScript on a port number, and takes it from
whichever Metro is listening there. If two worktrees are in play and only one
Metro is running, the app from one worktree silently runs the other's code
(and the other's backend settings).

Give each worktree its own port:

```bash
npx expo start --port 8082 --clear
```

and build the simulator app for the same port:

```bash
npx expo run:ios --port 8082
```

Pick any free port from 8081 up; just keep the two numbers the same within a
worktree and different between worktrees. `--clear` makes Metro re-read the
settings files; use it whenever you change `.env.local`.

Then check. Every development build logs where its code came from:

```
[Pania dev] JavaScript from: /Users/you/Projects/Pania/.claude/worktrees/some-worktree
[Pania dev] Backend: local database at http://127.0.0.1:56321
```

If the folder is not the one you are working in, the app is connected to
another worktree's Metro. Stop, and fix the port before trusting anything you
see on screen.

All worktrees build the same app (`com.pania.app`), so one simulator holds only
one of them at a time. Use a different simulator per worktree, or reinstall
when you switch.

## Using the live service on purpose

Rarely, you may need a development build to talk to the live service, for
example to reproduce a problem with a real account. Supply the live address
and key for that one run and add the opt-in:

```bash
EXPO_PUBLIC_ALLOW_LIVE_IN_DEV=1 npx expo start --clear
```

The log then shows a warning that starts `Backend: LIVE`. Anything you create
or delete is real. Never put `EXPO_PUBLIC_ALLOW_LIVE_IN_DEV` in a file; a
setting that is always on is the same as no guard.
