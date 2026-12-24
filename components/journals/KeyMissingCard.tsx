import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Fonts, Spacing } from '@/constants/theme';

// Figma: Pania file, "App: decisions", "Phone can't read earlier entries:
// options (draft by Claude)", frames 1 and 2. Headings are Gambarino (the
// draft shows Figtree only because Gambarino was not available in Figma).
const TEXT = '#282621';

interface KeyMissingCardProps {
  /**
   * `key-missing`: the account has entries and their key is not on this phone.
   * `unverified`: there is no key here and we could not find out why.
   */
  state: 'key-missing' | 'unverified';
  /** Frame 2 ("More help", with start fresh) instead of frame 1. */
  showHelp: boolean;
  checking: boolean;
  startingFresh: boolean;
  onCheckAgain: () => void;
  onMoreHelp: () => void;
  onStartFresh: () => void;
}

export default function KeyMissingCard({
  state,
  showHelp,
  checking,
  startingFresh,
  onCheckAgain,
  onMoreHelp,
  onStartFresh,
}: KeyMissingCardProps) {
  const busy = checking || startingFresh;

  const heading = (text: string) => (
    <Text style={[styles.heading, { fontFamily: Fonts.serif }]} accessibilityRole="header">
      {text}
    </Text>
  );
  const body = (text: string) => <Text style={[styles.body, { fontFamily: Fonts.sansMedium }]}>{text}</Text>;

  const button = (label: string, onPress: () => void) => (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }}
      style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
    >
      <Text style={[styles.buttonText, { fontFamily: Fonts.sansSemiBold }]}>{label}</Text>
    </Pressable>
  );

  const checkAgain = button(checking ? 'Checking…' : 'Check again', onCheckAgain);

  let content: React.ReactNode;
  if (state === 'unverified') {
    // No Figma frame for this case: the same card, with wording of our own.
    content = (
      <>
        {heading("This device couldn't check your journal")}
        {body(
          "Something got in the way of checking for the key to your journal, so your entries can't be shown or saved right now. Anything you have written before is safe."
        )}
        {body('Check that this device is online, then check again.')}
        {checkAgain}
      </>
    );
  } else if (showHelp) {
    content = (
      <>
        {heading("If the key doesn't arrive")}
        {body(
          'Check that iCloud Keychain is on, and that this device uses the same Apple account as the device you wrote on. Then check again.'
        )}
        {checkAgain}
        <View style={styles.divider} />
        {body(
          "If that device is gone and iCloud Keychain was never on, the key is gone too. No one can open those entries, and we're sorry. You can start fresh on this device. Your earlier entries stay where they are, in case the key ever turns up."
        )}
        {button(startingFresh ? 'Starting fresh…' : 'Start fresh on this device', onStartFresh)}
      </>
    );
  } else {
    content = (
      <>
        {heading("This device can't open your earlier entries yet")}
        {body(
          "Your entries are safe. They are locked with a key that only you hold, and that key hasn't reached this device. Pania never has it, so we can't unlock them for you."
        )}
        {body(
          'Turn on iCloud Keychain on this device, with the same Apple account as the device you wrote on. It can take a few minutes to arrive.'
        )}
        {checkAgain}
        <Pressable onPress={onMoreHelp} disabled={busy} hitSlop={8} accessibilityRole="button">
          {({ pressed }) => (
            <Text style={[styles.link, { fontFamily: Fonts.sansSemiBold, opacity: pressed ? 0.6 : 1 }]}>
              More help
            </Text>
          )}
        </Pressable>
      </>
    );
  }

  return (
    <View style={styles.card}>
      <LinearGradient
        colors={['rgba(255,255,255,0.70)', 'rgba(255,255,255,0.51)']}
        style={StyleSheet.absoluteFill}
      />
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    overflow: 'hidden',
    padding: 20,
    gap: 12,
    marginBottom: Spacing.md,
  },
  heading: {
    fontSize: 18,
    lineHeight: 22.5,
    color: TEXT,
  },
  body: {
    fontSize: 14,
    lineHeight: 18.9,
    color: TEXT,
  },
  button: {
    height: 40,
    borderRadius: 64,
    borderWidth: 1,
    borderColor: 'rgba(40, 38, 33, 0.16)',
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  buttonPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.5)',
  },
  buttonText: {
    fontSize: 14,
    lineHeight: 18.9,
    color: TEXT,
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(40, 38, 33, 0.12)',
  },
  link: {
    fontSize: 14,
    lineHeight: 18.9,
    color: TEXT,
    textAlign: 'center',
    textDecorationLine: 'underline',
  },
});
