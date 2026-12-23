import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Fonts } from '@/constants/theme';

/**
 * The one quiet line that takes the place of the voice cards once the person
 * has tapped "None of these speak to me" (Figma: "None of these - B", chosen).
 *
 * "Show again" is the only part that can be tapped. It uses the app's text-link
 * look from the sign-in screens: bold, the same dark text colour, no underline.
 */

interface VoicesSetAsideLineProps {
  onShowAgain: () => void;
}

const TEXT_COLOR = '#282621';

export default function VoicesSetAsideLine({ onShowAgain }: VoicesSetAsideLineProps) {
  return (
    <View style={styles.line}>
      <Text style={[styles.text, styles.quiet, { fontFamily: Fonts.sansMedium }]}>
        {'Voices set aside · '}
      </Text>
      <Pressable
        onPress={onShowAgain}
        hitSlop={{ top: 14, bottom: 14, left: 8, right: 16 }}
        accessibilityRole="button"
        accessibilityLabel="Show the voices again"
      >
        {({ pressed }) => (
          <Text style={[styles.text, { fontFamily: Fonts.sansBold, opacity: pressed ? 0.6 : 1 }]}>
            Show again
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // Figma: 28pt below the person's entry (whose bubble already leaves 16pt
  // under itself) and 26pt above the companion's reply.
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 26,
  },
  text: {
    fontSize: 14,
    lineHeight: 19,
    color: TEXT_COLOR,
  },
  quiet: {
    opacity: 0.6,
  },
});
