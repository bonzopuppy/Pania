import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Animated } from 'react-native';
import { Colors, Fonts, Typography, Spacing, BorderRadius } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { ChatMessage } from '@/contexts/ChatContext';
import MiniPattern from '@/assets/images/patterns/mini-pattern.svg';

const ROTATING_MESSAGES = [
  'Finding wisdom...',
  'Searching across traditions...',
  'Gathering voices...',
  'Exploring perspectives...',
];

const ROTATING_TRIGGER_TEXTS = ['Finding wisdom...', 'Finding more wisdom...'];

function RotatingLoadingText({ fontFamily }: { fontFamily?: string }) {
  const [index, setIndex] = useState(0);
  const fadeAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const interval = setInterval(() => {
      // Fade out
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }).start(() => {
        // Switch text
        setIndex((prev) => (prev + 1) % ROTATING_MESSAGES.length);
        // Fade in
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 150,
          useNativeDriver: true,
        }).start();
      });
    }, 2500);

    return () => clearInterval(interval);
  }, [fadeAnim]);

  return (
    <Animated.Text
      style={[
        styles.loadingText,
        {
          color: FigmaColors.text,
          fontFamily,
          opacity: fadeAnim,
        },
      ]}
    >
      {ROTATING_MESSAGES[index]}
    </Animated.Text>
  );
}

// Figma design colors
const FigmaColors = {
  text: '#282621',
  textSecondary: 'rgba(40, 38, 33, 0.6)',
  textMuted: 'rgba(40, 38, 33, 0.4)',
  userBubbleBackground: 'rgba(255, 255, 255, 0.64)',
};

interface ChatBubbleProps {
  message: ChatMessage;
  userName?: string | null;
  /** Greeting only: shown between the greeting and "What's on your mind?". */
  belowGreeting?: React.ReactNode;
}

export default function ChatBubble({ message, userName, belowGreeting }: ChatBubbleProps) {
  const colorScheme = useColorScheme() ?? 'light';
  const colors = Colors[colorScheme];
  const fonts = Fonts;

  // Determine if this is a user message (right-aligned with background)
  const isUserMessage = message.type === 'user_input' || message.type === 'user_response';

  // Render loading indicator
  if (message.type === 'loading') {
    const shouldRotate = message.text && ROTATING_TRIGGER_TEXTS.includes(message.text);

    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="small" color={FigmaColors.text} />
        {shouldRotate ? (
          <RotatingLoadingText fontFamily={fonts?.sans} />
        ) : (
          message.text && (
            <Text
              style={[
                styles.loadingText,
                {
                  color: FigmaColors.text,
                  fontFamily: fonts?.sans,
                },
              ]}
            >
              {message.text}
            </Text>
          )
        )}
      </View>
    );
  }

  // Render greeting (special styling - matches Figma)
  if (message.type === 'greeting') {
    return (
      <View style={styles.greetingContainer}>
        <Text
          style={[
            styles.greetingText,
            belowGreeting ? styles.greetingTextAboveNotice : null,
            {
              color: FigmaColors.text,
              fontFamily: fonts?.serif,
            },
          ]}
        >
          {message.text}
        </Text>
        {belowGreeting ? <View style={styles.belowGreeting}>{belowGreeting}</View> : null}
        <View style={styles.questionRow}>
          <MiniPattern width={24} height={24} />
          <Text
            style={[
              styles.questionText,
              {
                color: FigmaColors.text,
                fontFamily: fonts?.sansSemiBold,
              },
            ]}
          >
            {message.question ?? "What's on your mind?"}
          </Text>
        </View>
      </View>
    );
  }

  // Render clarifying question with acknowledgment
  if (message.type === 'clarifying_question') {
    return (
      <View style={styles.systemContainer}>
        {message.acknowledgment && (
          <Text
            style={[
              styles.acknowledgmentText,
              {
                color: FigmaColors.text,
                fontFamily: fonts?.sans,
              },
            ]}
          >
            {message.acknowledgment}
          </Text>
        )}
        <Text
          style={[
            styles.questionPrompt,
            {
              color: FigmaColors.text,
              fontFamily: fonts?.sans,
            },
          ]}
        >
          {message.text}
        </Text>
      </View>
    );
  }

  // Render voices intro
  if (message.type === 'voices_intro') {
    return (
      <View style={styles.systemContainer}>
        <Text
          style={[
            styles.voicesIntroText,
            {
              color: FigmaColors.text,
              fontFamily: fonts?.sans,
            },
          ]}
        >
          {message.text}
        </Text>
      </View>
    );
  }

  // Render reflection acknowledgment
  if (message.type === 'reflection_acknowledgment') {
    return (
      <View style={styles.systemContainer}>
        <Text
          style={[
            styles.acknowledgmentText,
            {
              color: FigmaColors.text,
              fontFamily: fonts?.sans,
            },
          ]}
        >
          {message.text}
        </Text>
      </View>
    );
  }

  // Skip rendering for voice_cards and selected_voice - handled separately
  // voices_declined is a record of the "None of these" tap and has nothing to show
  if (
    message.type === 'voice_cards' ||
    message.type === 'selected_voice' ||
    message.type === 'offered_voice' ||
    message.type === 'voices_declined'
  ) {
    return null;
  }

  // Render user messages (right-aligned with background)
  // At this point, only user_input and user_response types remain
  return (
    <View style={styles.userMessageWrapper}>
      <View style={styles.userBubble}>
        <Text
          style={[
            styles.userText,
            {
              color: FigmaColors.text,
              fontFamily: fonts?.sans,
            },
          ]}
        >
          {message.text}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Loading
  loadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.md,
  },
  loadingText: {
    fontSize: Typography.reading.fontSize,
  },

  // Greeting
  greetingContainer: {
    marginBottom: Spacing.md,
  },
  greetingText: {
    fontSize: 32,
    lineHeight: 40,
    marginBottom: Spacing.md,
  },
  // Figma ("Conversation, standing notice"): 24 above and below the notice
  greetingTextAboveNotice: {
    marginBottom: Spacing.lg,
  },
  belowGreeting: {
    marginBottom: Spacing.lg,
  },
  questionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  questionText: {
    fontSize: Typography.reading.fontSize,
    lineHeight: 24,
    // A question written from what Pania remembers can run to two lines.
    flexShrink: 1,
  },

  // System messages (left-aligned, no background)
  systemContainer: {
    marginBottom: Spacing.md,
    maxWidth: '90%',
  },
  systemText: {
    fontSize: Typography.reading.fontSize,
    lineHeight: Typography.reading.lineHeight,
  },
  acknowledgmentText: {
    fontSize: Typography.reading.fontSize,
    lineHeight: Typography.reading.lineHeight,
    marginBottom: Spacing.sm,
  },
  questionPrompt: {
    fontSize: Typography.reading.fontSize,
    lineHeight: Typography.reading.lineHeight,
  },
  voicesIntroText: {
    fontSize: Typography.reading.fontSize,
    lineHeight: Typography.reading.lineHeight,
  },

  // User messages (right-aligned with background)
  userMessageWrapper: {
    alignItems: 'flex-end',
    marginBottom: Spacing.md,
  },
  userBubble: {
    maxWidth: '85%',
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg,
    backgroundColor: FigmaColors.userBubbleBackground,
  },
  userText: {
    fontSize: Typography.reading.fontSize,
    lineHeight: Typography.reading.lineHeight,
  },
});

// The companion's own words. Shared with the reply shown while it is still
// arriving, so that one turns into the other without anything moving.
export const COMPANION_REPLY_COLOR = FigmaColors.text;
export const companionReplyStyles = {
  container: styles.systemContainer,
  text: styles.acknowledgmentText,
};
