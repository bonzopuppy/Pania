/**
 * Backend guard: stops a development build from using the live service by
 * accident (PAN-68).
 *
 * This file is pure logic. It imports nothing from React Native or Expo, so it
 * can be tested with plain Node (see services/__tests__). services/supabase.ts
 * passes in the real settings and acts on the answer.
 *
 * The rules:
 *  1. A release build (TestFlight, App Store, the EAS `production` and
 *     `preview` profiles) is never touched. Whatever address it was built
 *     with, the answer is "use it", exactly as before this guard existed.
 *  2. A development build pointed at the live project is refused, unless the
 *     person running it opted in for that run with
 *     EXPO_PUBLIC_ALLOW_LIVE_IN_DEV=1.
 *  3. A development build with no address at all is refused with a message
 *     that says how to set one up, instead of a cryptic crash.
 */

/** Supabase project ids that hold real people's accounts and journals. */
export const LIVE_PROJECT_REFS = ['eabqtjtkydpzqmsqwzoj'];

/** The value EXPO_PUBLIC_ALLOW_LIVE_IN_DEV must have to opt in. Nothing else counts. */
export const ALLOW_LIVE_VALUE = '1';

export const LOCAL_SETUP_DOC = 'docs/setup/LOCAL-DEVELOPMENT.md';

export type BackendKind = 'live' | 'local' | 'other' | 'none';

export type BackendDecision = {
  /** False means: do not create a client for this address. */
  allowed: boolean;
  kind: BackendKind;
  /** One line for the console (development) or the error screen (when refused). */
  message: string;
};

export type BackendCheckInput = {
  /** True in a development build (__DEV__), false in every release build. */
  isDev: boolean;
  /** EXPO_PUBLIC_SUPABASE_URL as built into the app. */
  url: string | undefined;
  /** EXPO_PUBLIC_ALLOW_LIVE_IN_DEV as built into the app. */
  allowLiveInDev: string | undefined;
};

/** Which kind of backend an address points at. Never throws. */
export function classifyBackend(url: string | undefined): BackendKind {
  const value = (url ?? '').trim().toLowerCase();
  if (!value) return 'none';
  if (LIVE_PROJECT_REFS.some((ref) => value.includes(ref))) return 'live';

  const host = hostOf(value);
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '10.0.2.2' || // the Android emulator's name for the computer it runs on
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^10\.\d+\.\d+\.\d+$/.test(host)
  ) {
    return 'local';
  }
  return 'other';
}

function hostOf(value: string): string {
  const withoutScheme = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  const authority = withoutScheme.split(/[/?#]/)[0];
  const hostAndPort = authority.includes('@') ? authority.slice(authority.lastIndexOf('@') + 1) : authority;
  if (hostAndPort.startsWith('[')) return hostAndPort.slice(0, hostAndPort.indexOf(']') + 1);
  return hostAndPort.split(':')[0];
}

/** Decides whether this build may use the address it was built with. */
export function checkBackend(input: BackendCheckInput): BackendDecision {
  const kind = classifyBackend(input.url);

  // Rule 1: release builds are never interfered with.
  if (!input.isDev) {
    return { allowed: true, kind, message: '' };
  }

  if (kind === 'live') {
    if (input.allowLiveInDev === ALLOW_LIVE_VALUE) {
      return {
        allowed: true,
        kind,
        message:
          'Backend: LIVE. This development build is using the real Pania service because ' +
          'EXPO_PUBLIC_ALLOW_LIVE_IN_DEV=1 is set. Anything you create or delete is real.',
      };
    }
    return {
      allowed: false,
      kind,
      message:
        'This development build is pointed at the LIVE Pania service, so it has been stopped ' +
        'before it could sign in or save anything. Point it at a local database instead ' +
        `(see ${LOCAL_SETUP_DOC}). If you really mean to use the live service for this run, ` +
        'start it with EXPO_PUBLIC_ALLOW_LIVE_IN_DEV=1.',
    };
  }

  if (kind === 'none') {
    return {
      allowed: false,
      kind,
      message:
        'This development build has no backend address (EXPO_PUBLIC_SUPABASE_URL is empty). ' +
        `Set one up for a local database: see ${LOCAL_SETUP_DOC}.`,
    };
  }

  return {
    allowed: true,
    kind,
    message:
      kind === 'local'
        ? `Backend: local database at ${input.url}`
        : `Backend: ${input.url} (not the live project, and not on this computer)`,
  };
}
