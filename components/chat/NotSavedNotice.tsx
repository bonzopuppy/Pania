import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Fonts } from '@/constants/theme';

// Figma: Pania file, "App: decisions", "Phone can't read earlier entries:
// options (draft by Claude)", frame 3 "Conversation, standing notice".
const TEXT = '#282621';

interface NotSavedNoticeProps {
  /** Opens the same help as the card on My Journals. */
  onWhatCanIDo: () => void;
}

/**
 * Shown for the whole of a conversation that this phone cannot save, because
 * it does not have the key to the person's journal.
 */
export default function NotSavedNotice({ onWhatCanIDo }: NotSavedNoticeProps) {
  return (
    <View style={styles.notice}>
      <LinearGradient
        colors={['rgba(255,255,255,0.70)', 'rgba(255,255,255,0.51)']}
        style={StyleSheet.absoluteFill}
      />
      <Text style={[styles.text, { fontFamily: Fonts.sansSemiBold }]}>{"This conversation won't be saved"}</Text>
      <Text style={[styles.text, { fontFamily: Fonts.sansMedium }]}>
        {"This device doesn't have the key to your journal yet. You can still talk, and nothing here will be kept."}
      </Text>
      <Pressable onPress={onWhatCanIDo} hitSlop={10} accessibilityRole="button">
        {({ pressed }) => (
          <Text style={[styles.text, styles.link, { fontFamily: Fonts.sansSemiBold, opacity: pressed ? 0.6 : 1 }]}>
            What can I do?
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    borderRadius: 16,
    overflow: 'hidden',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 4,
  },
  text: {
    fontSize: 14,
    lineHeight: 18.9,
    color: TEXT,
  },
  link: {
    textDecorationLine: 'underline',
  },
});
