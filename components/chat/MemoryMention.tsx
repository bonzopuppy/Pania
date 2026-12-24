import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { Fonts } from '@/constants/theme';

// Figma: Pania file, "App: decisions", "What Pania remembers: options (draft
// by Claude)", frame 4 "Mention in conversation".

interface MemoryMentionProps {
  /** Opens the "What Pania remembers" page. */
  onSeeWhat: () => void;
  /** Space the message above already leaves under itself; the line sits 12pt below its text. */
  spaceAbove: number;
}

/**
 * One quiet line under a reply that was written with what Pania remembers in
 * front of the companion. It is shown only when memory really was given.
 */
export default function MemoryMention({ onSeeWhat, spaceAbove }: MemoryMentionProps) {
  return (
    <Text style={[styles.text, { fontFamily: Fonts.sansMedium, marginTop: 12 - spaceAbove }]}>
      {'Drawing on what Pania remembers. '}
      <Text
        style={styles.link}
        onPress={onSeeWhat}
        suppressHighlighting
        accessibilityRole="link"
        accessibilityLabel="See what Pania remembers"
      >
        See what that is
      </Text>
    </Text>
  );
}

const styles = StyleSheet.create({
  text: {
    fontSize: 12,
    lineHeight: 16.2,
    color: 'rgba(40, 38, 33, 0.6)',
    marginBottom: 16,
  },
  link: {
    textDecorationLine: 'underline',
  },
});
