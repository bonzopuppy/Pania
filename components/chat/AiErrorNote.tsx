import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Fonts } from '@/constants/theme';

// Figma: Labs file, Pania page, "AI error state: options (draft by Claude)",
// Option 3: Above the text box (chosen). White pill, 40 high, 16 from each edge,
// 12 above the text box.
const FigmaColors = {
  background: '#FFFFFF',
  text: '#282621',
};

interface AiErrorNoteProps {
  /**
   * Whether what the user typed has been confirmed as stored. The note only
   * says "Your words are saved." when that is true.
   */
  wordsSaved: boolean;
  onRetry: () => void;
}

export default function AiErrorNote({ wordsSaved, onRetry }: AiErrorNoteProps) {
  const message = wordsSaved
    ? 'Pania couldn’t respond. Your words are saved.'
    : 'Pania couldn’t respond.';

  return (
    <View style={styles.wrapper}>
      <View style={styles.note} accessibilityRole="alert">
        <Text style={[styles.message, { fontFamily: Fonts?.sansMedium }]}>{message}</Text>
        <Pressable
          onPress={onRetry}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Retry"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <Text style={[styles.retry, { fontFamily: Fonts?.sansSemiBold }]}>Retry</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 16,
    // The text box below has 8 of its own top padding; together they make the 12 in Figma.
    paddingBottom: 4,
  },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 64,
    backgroundColor: FigmaColors.background,
    gap: 8,
  },
  message: {
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 19,
    color: FigmaColors.text,
  },
  retry: {
    fontSize: 14,
    lineHeight: 19,
    color: FigmaColors.text,
  },
});
