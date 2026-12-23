/**
 * Pania's own small native module for keeping the encryption key in the
 * person's iCloud Keychain (iOS only). See ios/PaniaKeyBackupModule.swift.
 *
 * `null` where the native code is not in the running app: Android, web, and
 * Expo Go.
 */
import { requireOptionalNativeModule } from 'expo';

export type PaniaKeyBackupNativeModule = {
  /** The stored value, or null when there is none on this device (yet). */
  getItem(account: string): Promise<string | null>;
  /** Adds the item. Resolves false, changing nothing, when one already exists. */
  addItem(account: string, value: string): Promise<boolean>;
  /** Removes the item here and from iCloud Keychain. */
  deleteItem(account: string): Promise<void>;
};

const PaniaKeyBackup = requireOptionalNativeModule<PaniaKeyBackupNativeModule>('PaniaKeyBackup');

export default PaniaKeyBackup;
