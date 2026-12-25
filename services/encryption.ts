/**
 * Client-Side Encryption Service
 * AES-256-GCM encryption for sensitive journal entry fields.
 *
 * Where the key lives:
 * - iPhone: one key per account, in the person's iCloud Keychain (through our
 *   own small module, modules/pania-key-backup). iOS syncs it to their other
 *   Apple devices, so a new or restored iPhone can read existing entries.
 *   Pania's servers never hold it.
 * - Android and web: unchanged. One key per device in expo-secure-store
 *   (Android Keystore) or localStorage (web), created when first needed.
 *
 * The decisions about which key an account gets are in services/keyVault.ts.
 */

// @ts-ignore — @noble/ciphers uses subpath exports
import { gcm } from '@noble/ciphers/aes';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import PaniaKeyBackup from '@/modules/pania-key-backup';
import { looksEncrypted } from './entryDecryption';
import {
  accountKeyName,
  confirmKeyMarker,
  deleteAccountKey,
  KeyMarkerStatus,
  KeyStore,
  KeyVaultResult,
  resolveAccountKey,
  startFreshKey,
} from './keyVault';
import { supabase } from './supabase';

export { looksEncrypted };

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  Crypto.getRandomValues(bytes);
  return bytes;
}

/** The single per-device key from before per-account keys ("legacy"). */
const LEGACY_KEY_STORAGE = 'pania_encryption_key';
const NONCE_LENGTH = 12; // 96 bits for AES-GCM

// Check if we're in a browser environment
const isBrowser = typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

/**
 * Per-account keys in iCloud Keychain are used on iPhone builds that contain
 * our native module. Everywhere else (Android, web, Expo Go) the app keeps
 * the single per-device key, exactly as before.
 */
const usesAccountKeys = Platform.OS === 'ios' && PaniaKeyBackup != null;

if (Platform.OS === 'ios' && !usesAccountKeys) {
  console.warn('Key backup module not found in this build: the encryption key stays on this device only.');
}

/**
 * Where the signed-in account stands with its encryption key on this device.
 * - `ready`: entries can be read and written.
 * - `key-missing`: the account already has a key and this device does not
 *   hold it (for example a new iPhone before iCloud Keychain has delivered
 *   the key, or with iCloud Keychain turned off). Entries cannot be read and
 *   nothing new is saved. Asking again later may return `ready`.
 * - `unverified`: no key here, and the server could not be reached to check
 *   whether the account already has one. Nothing is saved; ask again later.
 * - `signed-out`: nobody is signed in, so there is no account to hold a key.
 */
export type EncryptionKeyState = 'ready' | 'key-missing' | 'unverified' | 'signed-out';

/** Thrown by encryptField / decryptField when the key is not available. */
export class EncryptionKeyUnavailableError extends Error {
  state: Exclude<EncryptionKeyState, 'ready'>;

  constructor(state: Exclude<EncryptionKeyState, 'ready'>) {
    super(`Encryption key unavailable (${state})`);
    this.name = 'EncryptionKeyUnavailableError';
    this.state = state;
  }
}

/**
 * `key` locks new writing. `readKeys` are tried in turn when reading: `key`
 * first, then any others the account holds (only after a "start fresh").
 */
type KeyLookup =
  | { state: 'ready'; key: Uint8Array; readKeys: Uint8Array[] }
  | { state: Exclude<EncryptionKeyState, 'ready'> };

// Only a usable key is remembered. Every other state is looked up afresh, so
// the app recovers by itself once the key arrives from iCloud Keychain.
let cached: { owner: string; key: Uint8Array; readKeys: Uint8Array[] } | null = null;
let inFlight: { owner: string; promise: Promise<KeyLookup> } | null = null;
let lastState: EncryptionKeyState | null = null;
const stateListeners = new Set<(state: EncryptionKeyState) => void>();

const DEVICE_OWNER = '(device)';

function report(state: EncryptionKeyState) {
  if (state === lastState) return;
  lastState = state;
  stateListeners.forEach((listener) => listener(state));
}

/**
 * Be told when the key state changes (for a screen that explains
 * `key-missing`). Returns a function that stops the notifications.
 */
export function subscribeToEncryptionKeyState(listener: (state: EncryptionKeyState) => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

// --- Legacy (per-device) key ---

async function readLegacyKey(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return isBrowser ? window.localStorage.getItem(LEGACY_KEY_STORAGE) : null;
  }
  return SecureStore.getItemAsync(LEGACY_KEY_STORAGE);
}

async function removeLegacyKey(): Promise<void> {
  if (Platform.OS === 'web') {
    if (isBrowser) window.localStorage.removeItem(LEGACY_KEY_STORAGE);
    return;
  }
  await SecureStore.deleteItemAsync(LEGACY_KEY_STORAGE);
}

/** Android and web: the device key, created on first use. Today's behaviour. */
async function getOrCreateDeviceKey(): Promise<Uint8Array> {
  const storedKeyHex = await readLegacyKey();
  if (storedKeyHex) return hexToBytes(storedKeyHex);

  const newKey = randomBytes(32);
  const newKeyHex = bytesToHex(newKey);

  if (Platform.OS === 'web') {
    if (isBrowser) window.localStorage.setItem(LEGACY_KEY_STORAGE, newKeyHex);
  } else {
    await SecureStore.setItemAsync(LEGACY_KEY_STORAGE, newKeyHex);
  }
  return newKey;
}

// --- Per-account key (iPhone) ---

const iCloudKeychainStore: KeyStore = {
  get: (name) => PaniaKeyBackup!.getItem(name),
  add: (name, value) => PaniaKeyBackup!.addItem(name, value),
  remove: (name) => PaniaKeyBackup!.deleteItem(name),
  listNames: (prefix) => PaniaKeyBackup!.listAccounts(prefix),
};

// --- Development only: seeing the "this phone has no key" screens ---

/**
 * `key-hidden`: behave as if the account's own key has not reached this
 * device. Everything else is real: the server is asked whether the account
 * has entries, and "start fresh" really makes a key.
 * `key-hidden-offline`: the same, and the server cannot be asked either.
 */
export type DevKeyOverride = 'key-hidden' | 'key-hidden-offline';

let devKeyOverride: DevKeyOverride | null = null;

/**
 * Development builds only. In a release build `__DEV__` is false, this does
 * nothing, and the override can never be on. It is held in memory, so it is
 * also off again whenever the app restarts.
 */
export function setDevKeyOverride(override: DevKeyOverride | null): void {
  if (!__DEV__) return;
  devKeyOverride = override;
  clearEncryptionKeyCache();
}

export function getDevKeyOverride(): DevKeyOverride | null {
  return __DEV__ ? devKeyOverride : null;
}

/** The real key store, except that the account's own key cannot be seen or written. */
function storeWithKeyHidden(userId: string): KeyStore {
  const hidden = accountKeyName(userId);
  return {
    ...iCloudKeychainStore,
    get: (name) => (name === hidden ? Promise.resolve(null) : iCloudKeychainStore.get(name)),
    add: (name, value) => (name === hidden ? Promise.resolve(false) : iCloudKeychainStore.add(name, value)),
  };
}

function vaultDeps(userId: string) {
  const override = getDevKeyOverride();
  const offline = async (): Promise<string | null> => {
    throw new Error('Development override: pretending the server cannot be reached');
  };
  const pretendOffline = override === 'key-hidden-offline';
  return {
    userId,
    accountStore: override ? storeWithKeyHidden(userId) : iCloudKeychainStore,
    readLegacyKey: override ? async () => null : readLegacyKey,
    fetchEncryptedSample: pretendOffline ? offline : () => fetchEncryptedSample(userId),
    fetchMemorySample: pretendOffline ? offline : () => fetchMemorySample(userId),
    readKeyMarker: pretendOffline ? offline : () => readKeyMarker(userId),
    // The marker can never be changed or removed once written, and with the
    // key hidden no key could be kept to go with it. So a development
    // override never writes one.
    writeKeyMarker: override
      ? async (): Promise<'written' | 'exists'> => {
          throw new Error('Development override: the key marker is not written');
        }
      : (checkEncrypted: string) => writeKeyMarker(userId, checkEncrypted),
    makeKeyCheck,
    canDecrypt,
    generateKeyHex: () => bytesToHex(randomBytes(32)),
  };
}

// --- Key marker ---

/**
 * How this device's key stood against the account's marker when it was last
 * checked (see KeyMarkerStatus in keyVault.ts). Kept for this run of the app
 * only. `mismatch` means two phones hold different keys for the account;
 * nothing is done about it here beyond making it visible.
 */
const keyMarkerStatus = new Map<string, KeyMarkerStatus>();

/** For diagnostics: the marker status of the given account, if checked this run. */
export function getKeyMarkerStatus(userId: string): KeyMarkerStatus | null {
  return keyMarkerStatus.get(userId) ?? null;
}

/**
 * Makes sure the account has its marker, in the background, at most once per
 * run of the app for each account (a usable key is looked up once and then
 * remembered, so this is not reached again until the app restarts or the
 * person signs in again; an answer of "could not ask" is tried again then).
 * Never throws and never changes the key state.
 */
function confirmKeyMarkerOnce(userId: string, result: KeyVaultResult): void {
  if (getDevKeyOverride()) return;
  const known = keyMarkerStatus.get(userId);
  if (known && known !== 'unknown') return;
  keyMarkerStatus.set(userId, 'unknown');
  confirmKeyMarker(vaultDeps(userId), result)
    .then((status) => {
      if (status === 'not-applicable') {
        keyMarkerStatus.delete(userId);
        return;
      }
      keyMarkerStatus.set(userId, status);
      if (status === 'mismatch') {
        console.warn(
          'Key marker mismatch: the key on this device is not the one the account announced. ' +
            'Another device holds a different key for this account.'
        );
      }
    })
    .catch(() => undefined);
}

function toLookup(userId: string, result: KeyVaultResult): KeyLookup {
  if (result.state !== 'ready') {
    if (result.state === 'unverified') console.warn('Encryption key not available:', result.reason);
    return { state: result.state };
  }
  const key = hexToBytes(result.keyHex);
  const readKeys = [key, ...result.otherKeys.map(hexToBytes)];
  cached = { owner: userId, key, readKeys };
  confirmKeyMarkerOnce(userId, result);
  return { state: 'ready', key, readKeys };
}

/**
 * One encrypted value from the account's newest entries, or null when it has
 * none. Throws when the server cannot be asked.
 */
async function fetchEncryptedSample(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('journal_entries')
    .select('user_input')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(5);

  if (error) throw new Error(error.message);

  for (const row of data || []) {
    const value = (row as { user_input?: unknown }).user_input;
    if (typeof value === 'string' && looksEncrypted(value)) return value;
  }
  return null;
}

/**
 * The account's encrypted remembered note, or null when it has none. Throws
 * when the server cannot be asked. (Asked here directly: services/memory.ts
 * depends on this file, not the other way round.)
 */
async function fetchMemorySample(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('companion_memory')
    .select('memory_encrypted')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);

  const value = (data as { memory_encrypted?: unknown } | null)?.memory_encrypted;
  return typeof value === 'string' && looksEncrypted(value) ? value : null;
}

const KEY_MARKER_TABLE = 'account_key_marker';
/** What the marker holds, encrypted. It says nothing about the person. */
const KEY_CHECK_PHRASE = 'pania-key-check-v1';

/** The account's key marker, or null when none is written. Throws when the server cannot be asked. */
async function readKeyMarker(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from(KEY_MARKER_TABLE)
    .select('check_encrypted')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);

  const value = (data as { check_encrypted?: unknown } | null)?.check_encrypted;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Writes the account's marker. The table takes one row per account and
 * allows no change to it, so a second write is refused by the database
 * ("unique violation", code 23505): that is the answer `exists`.
 */
async function writeKeyMarker(userId: string, checkEncrypted: string): Promise<'written' | 'exists'> {
  const { error } = await supabase.from(KEY_MARKER_TABLE).insert({ user_id: userId, check_encrypted: checkEncrypted });
  if (!error) return 'written';
  if (error.code === '23505') return 'exists';
  throw new Error(error.message);
}

function makeKeyCheck(keyHex: string): string {
  return encryptWithKey(hexToBytes(keyHex), KEY_CHECK_PHRASE);
}

function canDecrypt(keyHex: string, sample: string): boolean {
  try {
    decryptWithKey(hexToBytes(keyHex), sample);
    return true;
  } catch {
    return false;
  }
}

async function currentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

async function lookUpKey(): Promise<KeyLookup> {
  if (!usesAccountKeys) {
    if (cached?.owner === DEVICE_OWNER) return { state: 'ready', key: cached.key, readKeys: cached.readKeys };
    const key = await getOrCreateDeviceKey();
    cached = { owner: DEVICE_OWNER, key, readKeys: [key] };
    return { state: 'ready', key, readKeys: [key] };
  }

  const userId = await currentUserId();
  if (!userId) return { state: 'signed-out' };
  if (cached?.owner === userId) return { state: 'ready', key: cached.key, readKeys: cached.readKeys };

  // Several entries are decrypted at once; let them share one lookup.
  if (inFlight?.owner === userId) return inFlight.promise;

  const promise = (async (): Promise<KeyLookup> => toLookup(userId, await resolveAccountKey(vaultDeps(userId))))();

  inFlight = { owner: userId, promise };
  try {
    return await promise;
  } finally {
    if (inFlight?.promise === promise) inFlight = null;
  }
}

async function requireKeys(): Promise<{ key: Uint8Array; readKeys: Uint8Array[] }> {
  const lookup = await lookUpKey();
  report(lookup.state);
  if (lookup.state !== 'ready') throw new EncryptionKeyUnavailableError(lookup.state);
  return lookup;
}

/**
 * Where the signed-in account stands with its key on this device. Safe to
 * call as often as needed; anything other than `ready` is checked afresh.
 */
export async function getEncryptionKeyState(): Promise<EncryptionKeyState> {
  const lookup = await lookUpKey();
  report(lookup.state);
  return lookup.state;
}

/**
 * "Start fresh on this phone". Call only after the person has confirmed.
 *
 * When the account is `key-missing`, makes one additional key for it on this
 * device so new entries can be written. Nothing is deleted or replaced, on
 * the device or on the server: earlier entries stay as they are and stay
 * unreadable here, and the account's original key can still arrive from
 * iCloud Keychain later, after which both are held. In any other state it
 * makes nothing. Returns where the account stands afterwards.
 *
 * iPhone only: Android and web never reach `key-missing`.
 */
export async function startFreshOnThisDevice(): Promise<EncryptionKeyState> {
  if (!usesAccountKeys) return getEncryptionKeyState();

  const userId = await currentUserId();
  if (!userId) return 'signed-out';

  // A lookup already on its way must not finish after ours and be mistaken for it.
  if (inFlight?.owner === userId) await inFlight.promise.catch(() => undefined);

  const result = await startFreshKey({
    ...vaultDeps(userId),
    generateKeyId: () => bytesToHex(randomBytes(16)),
  });
  const lookup = toLookup(userId, result);
  report(lookup.state);
  return lookup.state;
}

/** Forget the key held in memory (on sign-out). The stored key is untouched. */
export function clearEncryptionKeyCache(): void {
  cached = null;
  inFlight = null;
  lastState = null;
}

function encryptWithKey(key: Uint8Array, plaintext: string): string {
  const nonce = randomBytes(NONCE_LENGTH);
  const aes = gcm(key, nonce);
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = aes.encrypt(encoded);

  // Prepend nonce to ciphertext: [12-byte nonce][ciphertext+tag]
  const combined = new Uint8Array(NONCE_LENGTH + ciphertext.length);
  combined.set(nonce, 0);
  combined.set(ciphertext, NONCE_LENGTH);

  return bytesToBase64(combined);
}

function decryptWithKey(key: Uint8Array, encrypted: string): string {
  const combined = base64ToBytes(encrypted);

  const nonce = combined.slice(0, NONCE_LENGTH);
  const ciphertext = combined.slice(NONCE_LENGTH);

  const aes = gcm(key, nonce);
  const decrypted = aes.decrypt(ciphertext);

  return new TextDecoder().decode(decrypted);
}

/**
 * Encrypt a plaintext string. Returns a base64-encoded string
 * containing the nonce + ciphertext.
 * Throws EncryptionKeyUnavailableError when there is no key to write under.
 */
export async function encryptField(plaintext: string): Promise<string> {
  return encryptWithKey((await requireKeys()).key, plaintext);
}

/**
 * Decrypt a base64-encoded encrypted string back to plaintext.
 * Throws when the key is unavailable or does not open the value.
 */
export async function decryptField(encrypted: string): Promise<string> {
  const { readKeys } = await requireKeys();
  let lastError: unknown = new Error('No key to read with');
  for (const key of readKeys) {
    try {
      return decryptWithKey(key, encrypted);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * Delete the encryption key. Call on account deletion.
 * On iPhone this removes the account's key from iCloud Keychain as well, and
 * so from the person's other devices.
 * WARNING: This makes all encrypted data permanently unrecoverable.
 */
export async function deleteEncryptionKey(userId?: string): Promise<void> {
  clearEncryptionKeyCache();

  if (!usesAccountKeys) {
    await removeLegacyKey();
    return;
  }

  const accountId = userId ?? (await currentUserId());
  if (!accountId) return;

  await deleteAccountKey({
    userId: accountId,
    accountStore: iCloudKeychainStore,
    readLegacyKey,
    removeLegacyKey,
  });
}

// --- Helpers ---

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
