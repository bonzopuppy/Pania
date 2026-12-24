import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { checkBackend } from './backendGuard';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

// Development builds only (PAN-68). In a release build __DEV__ is false, this
// whole block is skipped, and the app starts exactly as it always has.
//
// A development build pointed at the live service stops here, before a client
// exists, so it cannot sign in, read or save anything there. Every other part
// of the app reaches the backend through this file, so stopping here stops all
// of it. The rules are in services/backendGuard.ts.
if (__DEV__) {
  const backend = checkBackend({
    isDev: true,
    url: process.env.EXPO_PUBLIC_SUPABASE_URL,
    allowLiveInDev: process.env.EXPO_PUBLIC_ALLOW_LIVE_IN_DEV,
  });

  // Which checkout this JavaScript was bundled from. Set by metro.config.js.
  // Simulator builds from different worktrees can end up loading each other's
  // code when they share one Metro server; this line shows which one you got.
  console.log(
    `[Pania dev] JavaScript from: ${process.env.EXPO_PUBLIC_DEV_PROJECT_ROOT || 'unknown (restart Metro to pick this up)'}`
  );

  if (!backend.allowed) {
    console.error(`[Pania dev] ${backend.message}`);
    throw new Error(backend.message);
  }
  if (backend.kind === 'live') {
    console.warn(`[Pania dev] ${backend.message}`);
  } else {
    console.log(`[Pania dev] ${backend.message}`);
  }
}

// Check if we're in a browser environment (not SSR)
const isBrowser = typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

// Custom storage adapter - uses SecureStore on native, localStorage on web (browser only)
const SecureStoreAdapter = {
  getItem: async (key: string) => {
    if (Platform.OS === 'web') {
      if (!isBrowser) return null;
      return window.localStorage.getItem(key);
    }
    return await SecureStore.getItemAsync(key);
  },
  setItem: async (key: string, value: string) => {
    if (Platform.OS === 'web') {
      if (!isBrowser) return;
      window.localStorage.setItem(key, value);
      return;
    }
    await SecureStore.setItemAsync(key, value);
  },
  removeItem: async (key: string) => {
    if (Platform.OS === 'web') {
      if (!isBrowser) return;
      window.localStorage.removeItem(key);
      return;
    }
    await SecureStore.deleteItemAsync(key);
  },
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: SecureStoreAdapter,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Initialize session on startup
supabase.auth.getSession().then(({ data: { session }, error }) => {
  console.log('=== Supabase Session Initialization ===');
  if (error) {
    console.error('Session initialization error:', error);
  }
  console.log('Session exists:', session ? 'YES' : 'NO');
  if (session) {
    console.log('Session user ID:', session.user.id);
    console.log('Session expires at:', new Date(session.expires_at! * 1000).toISOString());
  }
  console.log('=======================================');
}).catch((error) => {
  console.error('Failed to initialize session:', error);
});

// Types for our database
export type JournalEntry = {
  id: string;
  user_id: string;
  user_input: string;
  clarification: string | null;
  tradition: string | null;
  thinker: string | null;
  passage_text: string | null;
  source: string | null;
  context: string | null;
  reflection_question: string | null;
  notes: string | null;
  conversation_data: Record<string, unknown> | string | null;
  created_at: string;
  /**
   * Set by the app, never stored: true when this device could not decrypt the
   * entry's own words (user_input, clarification, notes, conversation_data).
   * Those fields are then blank rather than ciphertext.
   */
  unreadable?: boolean;
};

export type Profile = {
  id: string;
  name: string | null;
  email: string | null;
  created_at: string;
};
