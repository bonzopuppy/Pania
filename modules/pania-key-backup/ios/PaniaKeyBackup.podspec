Pod::Spec.new do |s|
  s.name           = 'PaniaKeyBackup'
  s.version        = '1.0.0'
  s.summary        = 'Stores the Pania encryption key in the iCloud-synced keychain'
  s.description    = 'Reads, adds and deletes one keychain item per account with iCloud Keychain sync turned on.'
  s.license        = 'UNLICENSED'
  s.author         = 'Pania'
  s.homepage       = 'https://pania.world'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = '**/*.{h,m,swift}'
end
