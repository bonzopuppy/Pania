/**
 * Account deletion: the order things happen in when a person deletes their
 * account.
 *
 * This file is pure logic. It imports nothing from React Native, Expo or
 * Supabase, so it can be tested with plain Node (see services/__tests__).
 * The real server call, keychain and storage are passed in by
 * services/auth.ts.
 *
 * The rules it enforces:
 *  1. The server goes first. One server action removes the sign-in and, with
 *     it, the profile, journal entries, remembered note, key marker and
 *     tradition preferences, all together or not at all.
 *  2. If the server did not confirm, nothing on this device is touched. The
 *     encryption key above all: the person's entries still exist, and without
 *     the key nobody could ever read them again. The person stays signed in
 *     and can try again.
 *  3. Only after the server confirms is the device cleaned up: the key
 *     (iCloud Keychain copy included), the local sign-in, the stored user id
 *     and onboarding flags. By then the account is gone, so a failure in any
 *     of these steps is logged and the rest still run. It is never reported
 *     as "the account was not deleted".
 */

export type AccountDeletionResult = {
  /** Set only when the account was NOT deleted. Nothing was removed locally. */
  error: Error | null;
  /**
   * False when the account was not deleted, or when it was deleted but this
   * device's encryption key could not be removed (it then opens nothing: the
   * entries it protected are gone).
   */
  keyRemoved: boolean;
};

export type AccountDeletionDeps = {
  /** The signed-in account's id, or null when nobody is signed in. */
  getUserId: () => Promise<string | null>;
  /** Asks the server to delete the caller's account. Resolves with an error if it did not. */
  deleteOnServer: () => Promise<{ error: Error | null }>;
  /** Removes this account's encryption key from the device and iCloud Keychain. */
  deleteEncryptionKey: (userId: string) => Promise<void>;
  /** Forgets the sign-in on this device. The server session is already gone. */
  signOutLocally: () => Promise<{ error: Error | null }>;
  /** Clears the stored user id and onboarding flags. */
  clearLocalData: () => Promise<void>;
  /** Where problems after the point of no return are written. */
  logError: (message: string, error: unknown) => void;
};

function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (value && typeof value === 'object' && 'message' in value && typeof value.message === 'string') {
    return new Error(value.message);
  }
  return new Error(String(value));
}

export async function runAccountDeletion(deps: AccountDeletionDeps): Promise<AccountDeletionResult> {
  // --- Before the point of no return: any failure leaves everything as it was.
  let userId: string | null;
  try {
    userId = await deps.getUserId();
  } catch (error) {
    return { error: toError(error), keyRemoved: false };
  }
  if (!userId) {
    return { error: new Error('No user logged in'), keyRemoved: false };
  }

  try {
    const { error } = await deps.deleteOnServer();
    if (error) return { error: toError(error), keyRemoved: false };
  } catch (error) {
    return { error: toError(error), keyRemoved: false };
  }

  // --- The account is gone. Clean up this device; nothing below can undo that.
  let keyRemoved = true;
  try {
    await deps.deleteEncryptionKey(userId);
  } catch (error) {
    keyRemoved = false;
    deps.logError('Account deleted, but its encryption key could not be removed from this device:', error);
  }

  try {
    const { error } = await deps.signOutLocally();
    if (error) deps.logError('Account deleted, but local sign-out reported a problem:', error);
  } catch (error) {
    deps.logError('Account deleted, but local sign-out reported a problem:', error);
  }

  try {
    await deps.clearLocalData();
  } catch (error) {
    deps.logError('Account deleted, but stored local data could not be cleared:', error);
  }

  return { error: null, keyRemoved };
}
