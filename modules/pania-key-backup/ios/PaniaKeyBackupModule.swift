import ExpoModulesCore
import Security

/**
 Keeps the Pania encryption key in the person's own iCloud Keychain.

 Each item is a generic password marked `kSecAttrSynchronizable`, so iOS copies
 it (end-to-end encrypted by Apple) to the person's other devices signed in to
 the same Apple account with iCloud Keychain turned on. With iCloud Keychain
 off the item simply stays on this device. Pania's servers never see it.

 Deliberately tiny: read one item, add one item, delete one item, and list the
 names of the items. There is no
 "overwrite": replacing a key would make everything written under the old one
 unreadable, so `addItem` refuses when an item already exists.
 */
public final class PaniaKeyBackupModule: Module {
  private static let service = "com.pania.app.encryption-key"

  public func definition() -> ModuleDefinition {
    Name("PaniaKeyBackup")

    AsyncFunction("getItem") { (account: String) -> String? in
      var query = Self.baseQuery(account)
      query[kSecMatchLimit as String] = kSecMatchLimitOne
      query[kSecReturnData as String] = kCFBooleanTrue

      var item: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &item)

      switch status {
      case errSecSuccess:
        guard let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
      case errSecItemNotFound:
        return nil
      default:
        throw KeychainException(status)
      }
    }

    // Returns true when the item was added, false when one already exists
    // (for example it arrived from another device in the meantime).
    AsyncFunction("addItem") { (account: String, value: String) -> Bool in
      var query = Self.baseQuery(account)
      query[kSecValueData as String] = Data(value.utf8)
      // Must not be a "ThisDeviceOnly" level, or the item cannot sync.
      query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock

      let status = SecItemAdd(query as CFDictionary, nil)

      switch status {
      case errSecSuccess:
        return true
      case errSecDuplicateItem:
        return false
      default:
        throw KeychainException(status)
      }
    }

    // The names of this app's items that start with the given text. Names
    // only; values are read one at a time with getItem.
    AsyncFunction("listAccounts") { (prefix: String) -> [String] in
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: Self.service,
        kSecAttrSynchronizable as String: kCFBooleanTrue as Any,
        kSecMatchLimit as String: kSecMatchLimitAll,
        kSecReturnAttributes as String: kCFBooleanTrue as Any
      ]

      var result: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &result)

      switch status {
      case errSecSuccess:
        let items = result as? [[String: Any]] ?? []
        return items
          .compactMap { $0[kSecAttrAccount as String] as? String }
          .filter { $0.hasPrefix(prefix) }
      case errSecItemNotFound:
        return []
      default:
        throw KeychainException(status)
      }
    }

    // Deleting a synced item removes it from iCloud Keychain, and so from the
    // person's other devices too.
    AsyncFunction("deleteItem") { (account: String) in
      let status = SecItemDelete(Self.baseQuery(account) as CFDictionary)
      if status != errSecSuccess && status != errSecItemNotFound {
        throw KeychainException(status)
      }
    }
  }

  private static func baseQuery(_ account: String) -> [String: Any] {
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrSynchronizable as String: kCFBooleanTrue as Any
    ]
  }
}

internal final class KeychainException: GenericException<OSStatus> {
  override var reason: String {
    let message = SecCopyErrorMessageString(param, nil) as String? ?? "unknown error"
    return "Keychain error \(param): \(message)"
  }
}
