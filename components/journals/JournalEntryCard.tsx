import React, { useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, Animated, Alert } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Swipeable } from 'react-native-gesture-handler';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Fonts, Spacing, Palette, Typography } from '@/constants/theme';
import { JournalEntry, ConversationData, getOtherVoiceNames, getCompanionLastWords } from '@/services/journal';
import { buildCompanionTranscript } from '@/services/companion';
import { COPY_CONVERSATION_ENABLED, conversationAsText } from '@/services/copyConversation';
import PromptIcon from '@/assets/images/icons/prompt.svg';
import DeleteIcon from '@/assets/images/icons/delete.svg';
import MiniPattern from '@/assets/images/patterns/mini-pattern.svg';

type Tradition = 'stoicism' | 'christianity' | 'buddhism' | 'sufism' | 'taoism' | 'judaism';

// Fixed colors for journal cards (always on light background)
const CardColors = {
  text: '#282621',
  textMuted: '#9A948C',
  buttonPrimary: '#6B635A',
  backgroundInput: '#FFFDFA',
  // The primary text at 60%, for lines that stand in for words we cannot show
  textQuiet: 'rgba(40, 38, 33, 0.6)',
};

// Figma: Pania file, "App: decisions", "Phone can't read earlier entries:
// options (draft by Claude)". Shown in place of the person's own words, and of
// the companion's, when this phone cannot open the entry.
const CANT_BE_SHOWN = "Can't be shown on this device";
const CONVERSATION_CANT_BE_SHOWN = "This conversation can't be shown on this device.";

// "9:41 AM" in the device's local time
function formatEntryTime(dateString: string): string {
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return '';
  const hours = date.getHours();
  const minutes = date.getMinutes().toString().padStart(2, '0');
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`;
}

interface JournalEntryCardProps {
  entry: JournalEntry;
  onPress?: (entry: JournalEntry) => void;
  onContinue?: (entry: JournalEntry) => void;
  onDelete?: (entry: JournalEntry) => void;
  // Called as the delete button starts to slide into view, with the card's
  // outer view so the screen can measure where it sits.
  onSwipeOpen?: (card: View | null) => void;
}

export default function JournalEntryCard({ entry, onPress, onContinue, onDelete, onSwipeOpen }: JournalEntryCardProps) {
  const fonts = Fonts;
  const swipeableRef = useRef<Swipeable>(null);
  const cardRef = useRef<View>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const isComplete = !!entry.thinker;
  // This phone could not open the entry's private words. The voice is not
  // private text, so it still shows.
  const unreadable = !!entry.unreadable;
  const traditionColors = isComplete
    ? Palette.traditions[(entry.tradition as Tradition) || 'stoicism'] || Palette.traditions.stoicism
    : { primary: CardColors.textMuted, light: CardColors.backgroundInput };

  const conversationData = entry.conversation_data as ConversationData | null;
  const hasConversationData = conversationData && conversationData.messages?.length > 0;

  // Voices in this conversation beyond the one the card shows
  const otherVoices = isComplete ? getOtherVoiceNames(entry) : [];

  // With no chosen voice, the card shows the companion's last words instead
  const companionLastWords = isComplete ? null : getCompanionLastWords(entry);

  const handleDelete = () => {
    swipeableRef.current?.close();
    setShowDeleteModal(true);
  };

  const confirmDelete = () => {
    setShowDeleteModal(false);
    onDelete?.(entry);
  };

  const renderRightActions = (
    _progress: Animated.AnimatedInterpolation<number>,
    dragX: Animated.AnimatedInterpolation<number>
  ) => {
    const scale = dragX.interpolate({
      inputRange: [-80, 0],
      outputRange: [1, 0.5],
      extrapolate: 'clamp',
    });

    return (
      <Pressable onPress={handleDelete} style={styles.deleteAction}>
        <Animated.View style={[styles.deleteActionInner, { transform: [{ scale }] }]}>
          <DeleteIcon width={32} height={32} />
        </Animated.View>
      </Pressable>
    );
  };

  // Long press copies the whole conversation as plain text. No button shows
  // for it; one switch (COPY_CONVERSATION_ENABLED) turns it off.
  const handleLongPress = async () => {
    const text = conversationAsText(entry, buildCompanionTranscript);
    if (!text) return;
    try {
      await Clipboard.setStringAsync(text);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      Alert.alert('Copied');
    } catch {
      // Nothing was copied, so nothing is said.
    }
  };

  const handlePress = () => {
    if (onPress) {
      onPress(entry);
      return;
    }

    // Always restore the conversation in the chat interface
    if (hasConversationData) {
      router.push(`/chat?restore=${entry.id}`);
    } else if (onContinue) {
      onContinue(entry);
    }
  };

  // Creation time shown above the card, outside the swipeable area, so the
  // card and its delete button keep their own size and position.
  const timeLabel = (
    <Text style={[styles.timeLabel, { color: CardColors.text, fontFamily: fonts?.sansMedium }]}>
      {formatEntryTime(entry.created_at)}
    </Text>
  );

  const deleteModal = (
    <Modal
      visible={showDeleteModal}
      transparent
      animationType="fade"
      onRequestClose={() => setShowDeleteModal(false)}
    >
      <Pressable
        style={styles.modalOverlay}
        onPress={() => setShowDeleteModal(false)}
      >
        <View
          style={styles.modalContainer}
          onStartShouldSetResponder={() => true}
        >
          <BlurView intensity={80} tint="light" style={styles.modalBlur}>
            <View style={styles.modalContent}>
              <View style={styles.modalTextSection}>
                <Text style={[styles.modalTitle, { fontFamily: fonts?.sansSemiBold }]}>
                  Delete Entry
                </Text>
                <Text style={[styles.modalDescription, { fontFamily: fonts?.sans }]}>
                  This will permanently delete this journal entry. This cannot be undone.
                </Text>
              </View>

              <View style={styles.modalButtons}>
                <Pressable
                  onPress={confirmDelete}
                  style={({ pressed }) => [
                    styles.modalButton,
                    { opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <Text style={[styles.modalButtonTextDestructive, { fontFamily: fonts?.sansSemiBold }]}>
                    Yes, delete it
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => setShowDeleteModal(false)}
                  style={({ pressed }) => [
                    styles.modalButton,
                    { opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <Text style={[styles.modalButtonText, { fontFamily: fonts?.sansMedium }]}>
                    Cancel
                  </Text>
                </Pressable>
              </View>
            </View>
          </BlurView>
        </View>
      </Pressable>
    </Modal>
  );

  // Incomplete entry card (no voice selected)
  if (!isComplete) {
    return (
      <View>
      {timeLabel}
      <View ref={cardRef} collapsable={false}>
      <Swipeable
        ref={swipeableRef}
        renderRightActions={onDelete ? renderRightActions : undefined}
        overshootRight={false}
        friction={2}
        onSwipeableWillOpen={() => onSwipeOpen?.(cardRef.current)}
      >
      {deleteModal}
      <Pressable
        onPress={handlePress}
        onLongPress={COPY_CONVERSATION_ENABLED ? handleLongPress : undefined}
        style={({ pressed }) => [
          styles.cardContainer,
          {
            opacity: pressed ? 0.9 : 1,
            transform: [{ scale: pressed ? 0.99 : 1 }],
          },
        ]}
      >
        <BlurView intensity={20} tint="light" style={styles.blurView}>
          {/* Match calendar background color */}
          <LinearGradient
            colors={['rgba(255,251,245,0.92)', 'rgba(255,249,240,0.80)']}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.cardContent}>
            {/* Prompt row */}
            <View style={styles.promptRow}>
              <PromptIcon width={16} height={16} color={CardColors.text} />
              <Text
                style={[
                  styles.promptText,
                  {
                    color: unreadable ? CardColors.textQuiet : CardColors.text,
                    fontFamily: fonts?.sansMedium,
                  },
                ]}
                numberOfLines={2}
              >
                {unreadable ? CANT_BE_SHOWN : entry.user_input}
              </Text>
            </View>

            {unreadable ? (
            /* The companion's words are private too */
            <View style={styles.thinkerContainer}>
              <Text
                style={[
                  styles.companionWords,
                  {
                    color: CardColors.textQuiet,
                    fontFamily: fonts?.sansMedium,
                  },
                ]}
              >
                {CONVERSATION_CANT_BE_SHOWN}
              </Text>
            </View>
            ) : companionLastWords ? (
            /* The companion's last words, in place of a chosen voice */
            <View style={styles.thinkerContainer}>
              <Text
                style={[
                  styles.companionWords,
                  {
                    color: CardColors.text,
                    fontFamily: fonts?.sansMedium,
                  },
                ]}
                numberOfLines={2}
              >
                {companionLastWords}
              </Text>
            </View>
            ) : (
            /* Nothing from the companion saved yet */
            <View style={[styles.thinkerContainer, styles.incompleteContainer]}>
              <Text
                style={[
                  styles.incompleteLabel,
                  {
                    color: CardColors.textMuted,
                    fontFamily: fonts?.sansMedium,
                  },
                ]}
              >
                Incomplete
              </Text>
              <Text
                style={[
                  styles.continueAction,
                  {
                    color: CardColors.buttonPrimary,
                    fontFamily: fonts?.sansSemiBold,
                  },
                ]}
              >
                Tap to continue
              </Text>
            </View>
            )}
          </View>
        </BlurView>
      </Pressable>
      </Swipeable>
      </View>
      </View>
    );
  }

  // Complete entry card (with voice selected)
  return (
    <View>
      {timeLabel}
      <View ref={cardRef} collapsable={false}>
    <Swipeable
      ref={swipeableRef}
      renderRightActions={onDelete ? renderRightActions : undefined}
      overshootRight={false}
      friction={2}
      onSwipeableWillOpen={() => onSwipeOpen?.(cardRef.current)}
    >
    {deleteModal}
    <Pressable
      onPress={handlePress}
      onLongPress={COPY_CONVERSATION_ENABLED ? handleLongPress : undefined}
      style={({ pressed }) => [
        styles.cardContainer,
        {
          opacity: pressed ? 0.9 : 1,
          transform: [{ scale: pressed ? 0.99 : 1 }],
        },
      ]}
    >
      <BlurView intensity={20} tint="light" style={styles.blurView}>
        {/* Match calendar background color */}
        <LinearGradient
          colors={['rgba(255,251,245,0.92)', 'rgba(255,249,240,0.80)']}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.cardContent}>
          {/* Prompt row */}
          <View style={styles.promptRow}>
            <PromptIcon width={16} height={16} color={CardColors.text} />
            <Text
              style={[
                styles.promptText,
                {
                  color: unreadable ? CardColors.textQuiet : CardColors.text,
                  fontFamily: fonts?.sansMedium,
                },
              ]}
              numberOfLines={2}
            >
              {unreadable ? CANT_BE_SHOWN : entry.user_input}
            </Text>
          </View>

          {/* Thinker container with gradient overlay - pure white background */}
          <View style={styles.thinkerContainer}>
            {/* Tradition gradient overlay with smooth transition */}
            <LinearGradient
              colors={[
                `${traditionColors.primary}40`, // 25% opacity at top
                `${traditionColors.primary}20`, // 12% opacity
                `${traditionColors.primary}08`, // 3% opacity
                'transparent',
              ]}
              locations={[0, 0.15, 0.35, 0.55]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={styles.traditionGradient}
            />

            {/* Tradition icon in top-right */}
            <View style={styles.traditionIconContainer}>
              <MiniPattern width={16} height={16} color={traditionColors.primary} />
            </View>

            {/* Thinker name */}
            <Text
              style={[
                styles.thinkerName,
                {
                  color: CardColors.text,
                  fontFamily: fonts?.serif,
                },
              ]}
              numberOfLines={1}
            >
              {entry.thinker}
            </Text>

            {/* Quote text */}
            <Text
              style={[
                styles.quoteText,
                {
                  color: CardColors.text,
                  fontFamily: fonts?.serif,
                },
              ]}
              numberOfLines={2}
            >
              "{entry.passage_text || 'No passage saved'}"
            </Text>
          </View>

          {/* The other voices in this conversation */}
          {otherVoices.length > 0 && (
            <Text
              style={[
                styles.otherVoices,
                {
                  color: CardColors.text,
                  fontFamily: fonts?.sansMedium,
                },
              ]}
              numberOfLines={1}
            >
              + {otherVoices.length} more {otherVoices.length === 1 ? 'voice' : 'voices'}: {otherVoices.join(', ')}
            </Text>
          )}
        </View>
      </BlurView>
    </Pressable>
    </Swipeable>
    </View>
      </View>
  );
}

const styles = StyleSheet.create({
  timeLabel: {
    fontSize: 12,
    lineHeight: 15,
    opacity: 0.6,
    marginLeft: Spacing.sm,
    marginBottom: 6,
  },
  cardContainer: {
    borderRadius: 24,
    overflow: 'hidden',
    marginBottom: Spacing.md,
  },
  blurView: {
    borderRadius: 24,
    overflow: 'hidden',
  },
  cardContent: {
    paddingTop: Spacing.md,
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
    gap: Spacing.md,
  },
  promptRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  promptText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  thinkerContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: Spacing.md,
    marginHorizontal: -Spacing.sm,
    overflow: 'hidden',
  },
  incompleteContainer: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(0,0,0,0.15)',
    backgroundColor: 'transparent',
  },
  traditionGradient: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 8,
  },
  traditionIconContainer: {
    position: 'absolute',
    top: Spacing.sm,
    right: Spacing.sm,
  },
  thinkerName: {
    fontSize: 20,
    lineHeight: 26,
    marginBottom: 9,
  },
  quoteText: {
    fontSize: Typography.readingQuote.fontSize,
    lineHeight: Typography.readingQuote.lineHeight,
  },
  // Sits 8 below the voice and leaves 12 beneath it, inside a card whose
  // rows are otherwise 16 apart with 8 at the bottom.
  otherVoices: {
    fontSize: 12,
    lineHeight: 15,
    opacity: 0.6,
    marginTop: Spacing.sm - Spacing.md,
    marginLeft: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  companionWords: {
    fontSize: 14,
    lineHeight: 20,
  },
  incompleteLabel: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 2,
  },
  continueAction: {
    fontSize: 14,
    lineHeight: 20,
  },
  deleteAction: {
    justifyContent: 'center',
    alignItems: 'center',
    width: 80,
    marginBottom: Spacing.md,
  },
  deleteActionInner: {
    justifyContent: 'center',
    alignItems: 'center',
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FF4245',
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  modalContainer: {
    width: 300,
    borderRadius: 24,
    overflow: 'hidden',
  },
  modalBlur: {
    borderRadius: 24,
    overflow: 'hidden',
  },
  modalContent: {
    padding: 14,
    gap: 10,
  },
  modalTextSection: {
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 24,
  },
  modalTitle: {
    fontSize: 17,
    color: '#000000',
    textAlign: 'center',
    marginBottom: 4,
  },
  modalDescription: {
    fontSize: 13,
    color: '#000000',
    textAlign: 'center',
    lineHeight: 18,
  },
  modalButtons: {
    gap: 10,
  },
  modalButton: {
    height: 48,
    borderRadius: 100,
    backgroundColor: 'rgba(120,120,128,0.16)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalButtonTextDestructive: {
    fontSize: 17,
    color: '#FF383C',
  },
  modalButtonText: {
    fontSize: 17,
    color: '#000000',
  },
});
