import React, { useRef, useEffect, useState } from 'react';
import { ScrollView, View, Text, StyleSheet, Keyboard, Platform } from 'react-native';
import { Spacing, Fonts, Typography } from '@/constants/theme';
import { ChatMessage } from '@/contexts/ChatContext';
import { Passage } from '@/services/ai';
import ChatBubble from './ChatBubble';
import VoiceCardsRow from './VoiceCardsRow';
import VoicesSetAsideLine from './VoicesSetAsideLine';
import ExpandedVoice from './ExpandedVoice';
import PromptChips from './PromptChips';
import ArrivingReply, { ArrivingReplySource } from './ArrivingReply';
import MemoryMention from './MemoryMention';

const FigmaColors = {
  text: '#282621',
};

interface ChatMessageListProps {
  messages: ChatMessage[];
  userName?: string | null;
  stage?: string;
  onSelectVoice: (voice: Passage) => void;
  onSeeAnother: () => void;
  onSave: () => void;
  onSelectPrompt?: (prompt: string) => void;
  onNoneSelected?: () => void;
  /** True once the person has set the voice cards aside: one quiet line stands in for them. */
  voicesFolded?: boolean;
  onShowVoicesAgain?: () => void;
  showPromptChips?: boolean;
  isSaving?: boolean;
  isSaved?: boolean;
  bottomInset?: number;
  /** True when the voice cards could not be loaded: the grey placeholders must go. */
  hideSkeleton?: boolean;
  /** Set while the companion's reply is being written; it shows below the messages. */
  arrivingReply?: ArrivingReplySource | null;
  onArrivingReplySettled?: () => void;
  /**
   * The standing "this conversation won't be saved" notice. It sits under the
   * greeting, or at the very top when the conversation has no greeting.
   */
  notice?: React.ReactNode;
  /** Opens "What Pania remembers" from the line under a reply that drew on it. */
  onSeeMemory?: () => void;
}

export default function ChatMessageList({
  messages,
  userName,
  stage,
  onSelectVoice,
  onSeeAnother,
  onSave,
  onSelectPrompt,
  onNoneSelected,
  voicesFolded = false,
  onShowVoicesAgain,
  showPromptChips = false,
  isSaving = false,
  isSaved = false,
  bottomInset = 0,
  hideSkeleton = false,
  arrivingReply = null,
  onArrivingReplySettled,
  notice = null,
  onSeeMemory,
}: ChatMessageListProps) {
  const fonts = Fonts;
  const scrollViewRef = useRef<ScrollView>(null);
  const wrapperRef = useRef<View>(null);

  // Keeping the chat clear of the keyboard (iOS). We used to let the list
  // follow the keyboard by itself, but it shifted by whatever the phone
  // reported on every keyboard announcement, and on a real phone those can
  // arrive with each keystroke, so the chat crept up behind the text box.
  // Instead we work out how much of the list the keyboard actually covers and
  // move only when that amount changes. The same announcement repeated any
  // number of times now does nothing.
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const [listBottom, setListBottom] = useState<number | null>(null);
  // Where the list ends when no keyboard is showing. The list itself changes
  // size behind the keyboard (the text box under it grows and shrinks), which
  // must not move what the person is reading, so the shift is measured from
  // this resting position.
  const [restingBottom, setRestingBottom] = useState<number | null>(null);
  // Room to leave at the end of the list so its last lines can clear the keyboard.
  const keyboardOverlap =
    keyboardTop !== null && listBottom !== null
      ? Math.max(0, Math.round(listBottom - keyboardTop))
      : 0;
  // How far the chat should sit above its resting place.
  const keyboardShift =
    keyboardTop !== null && restingBottom !== null
      ? Math.max(0, Math.round(restingBottom - keyboardTop))
      : 0;
  const previousShiftRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const contentHeightRef = useRef(0);
  const listHeightRef = useRef(0);
  const keyboardTopRef = useRef<number | null>(null);
  const pendingMoveRef = useRef<{ to: number; at: number } | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const changeSub = Keyboard.addListener('keyboardWillChangeFrame', (event) => {
      keyboardTopRef.current = event.endCoordinates.screenY;
      setKeyboardTop(event.endCoordinates.screenY);
    });
    const hideSub = Keyboard.addListener('keyboardWillHide', () => {
      keyboardTopRef.current = null;
      setKeyboardTop(null);
    });
    return () => {
      changeSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    const change = keyboardShift - previousShiftRef.current;
    previousShiftRef.current = keyboardShift;
    if (change === 0) return;
    // Move the chat by exactly the amount the covered area changed, so what
    // the person was reading stays in the same place above the keyboard.
    const furthest = Math.max(
      0,
      contentHeightRef.current + keyboardOverlap - listHeightRef.current
    );
    // If we started moving a moment ago, the list is still on its way there:
    // measure from where it is heading, not from where it happens to be.
    const recentMove = pendingMoveRef.current;
    const from =
      recentMove && Date.now() - recentMove.at < 500 ? recentMove.to : scrollOffsetRef.current;
    const target = Math.min(furthest, Math.max(0, from + change));
    pendingMoveRef.current = { to: target, at: Date.now() };
    scrollViewRef.current?.scrollTo({ y: target, animated: true });
  }, [keyboardShift, keyboardOverlap]);

  const measureList = () => {
    wrapperRef.current?.measureInWindow((_x, y, _width, height) => {
      listHeightRef.current = height;
      setListBottom(y + height);
      if (keyboardTopRef.current === null) setRestingBottom(y + height);
    });
  };

  // Auto-scroll to bottom when new messages arrive or skeleton cards appear
  useEffect(() => {
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 100);
  }, [messages, stage]);

  // The quiet line under the companion's latest reply, when that reply was
  // written with what Pania remembers. It goes once the person writes again.
  const lastMessage = messages[messages.length - 1];
  const memoryMention =
    onSeeMemory &&
    !arrivingReply &&
    lastMessage &&
    (lastMessage.type === 'reflection_acknowledgment' || lastMessage.type === 'offered_voice') &&
    lastMessage.usedMemory ? (
      <MemoryMention
        onSeeWhat={onSeeMemory}
        // The reply leaves 24pt under its text; a voice's question leaves 16pt.
        spaceAbove={lastMessage.type === 'offered_voice' ? Spacing.md : Spacing.lg}
      />
    ) : null;

  const renderMessage = (message: ChatMessage, index: number) => {
    // Handle voice_cards specially
    if (message.type === 'voice_cards') {
      // Set aside with "None of these speak to me": the cards and their heading
      // fold away and one quiet line stands in their place (Figma: "None of
      // these - B"). "Show again" brings the same cards back right here.
      if (voicesFolded) {
        return <VoicesSetAsideLine key={message.id} onShowAgain={() => onShowVoicesAgain?.()} />;
      }
      return (
        <VoiceCardsRow
          key={message.id}
          voices={message.voices}
          onSelectVoice={onSelectVoice}
          onNoneSelected={onNoneSelected}
        />
      );
    }

    // A voice the person chose, or a single voice the companion brought later.
    // Both use the same card; only a chosen voice can be swapped for another.
    if (message.type === 'selected_voice' || message.type === 'offered_voice') {
      const reflectionText = message.voice.reflectionQuestion || 'How does this resonate with your situation?';
      // Only show "See another voice" before the user has reflected
      const canSeeAnother = message.type === 'selected_voice' && stage === 'voice_selected';
      return (
        <View key={message.id}>
          <ExpandedVoice
            voice={message.voice}
            onSeeAnother={onSeeAnother}
            onSave={onSave}
            isSaving={isSaving}
            isSaved={isSaved}
            showSeeAnother={canSeeAnother}
          />
          {/* Follow-up question outside the card */}
          <View style={styles.followUpContainer}>
            <Text
              style={[
                styles.followUpLabel,
                {
                  color: FigmaColors.text,
                  fontFamily: fonts?.sans,
                },
              ]}
            >
              A question to sit with:
            </Text>
            <Text
              style={[
                styles.followUpText,
                {
                  color: FigmaColors.text,
                  fontFamily: fonts?.sans,
                },
              ]}
            >
              {reflectionText}
            </Text>
          </View>
        </View>
      );
    }

    // The sentence that introduces the cards folds away with them. It also
    // stays away once a voice has been chosen from cards that were set aside:
    // the cards it introduced are gone and the companion's reply now follows it.
    if (message.type === 'voices_intro') {
      const next = messages[index + 1]?.type;
      if ((voicesFolded && next === 'voice_cards') || next === 'voices_declined') {
        return null;
      }
    }

    // Render greeting with prompt chips inline (chips handle their own fade animation)
    if (message.type === 'greeting' && onSelectPrompt) {
      return (
        <View key={message.id}>
          <ChatBubble message={message} userName={userName} belowGreeting={index === 0 ? notice : null} />
          <PromptChips onSelect={onSelectPrompt} visible={showPromptChips} />
        </View>
      );
    }

    // Render regular chat bubbles
    return (
      <ChatBubble
        key={message.id}
        message={message}
        userName={userName}
      />
    );
  };

  return (
    <View ref={wrapperRef} style={styles.scrollView} onLayout={measureList}>
    <ScrollView
      ref={scrollViewRef}
      style={styles.scrollView}
      contentContainerStyle={[
        styles.contentContainer,
        { paddingBottom: bottomInset + Spacing.xl },
      ]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentInset={{ bottom: keyboardOverlap }}
      scrollIndicatorInsets={{ bottom: keyboardOverlap }}
      scrollEventThrottle={16}
      onScroll={(event) => {
        scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
      }}
      onContentSizeChange={(_width, height) => {
        contentHeightRef.current = height;
      }}
    >
      {notice && messages[0]?.type !== 'greeting' ? <View style={styles.noticeAtTop}>{notice}</View> : null}
      {messages.map((message, index) => renderMessage(message, index))}
      {memoryMention}
      {arrivingReply && (
        <ArrivingReply
          source={arrivingReply}
          onSettled={() => onArrivingReplySettled?.()}
          onGrow={() => scrollViewRef.current?.scrollToEnd({ animated: true })}
        />
      )}
      {stage === 'loading_voices' && !hideSkeleton && (
        <VoiceCardsRow skeleton />
      )}
    </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  scrollView: {
    flex: 1,
  },
  contentContainer: {
    paddingTop: Spacing.xxl,
    paddingHorizontal: Spacing.lg,
  },
  noticeAtTop: {
    marginBottom: Spacing.lg,
  },
  followUpContainer: {
    marginHorizontal: Spacing.md,
    marginBottom: Spacing.md,
  },
  followUpLabel: {
    fontSize: Typography.reading.fontSize,
    lineHeight: Typography.reading.lineHeight,
    marginBottom: 4,
  },
  followUpText: {
    fontSize: Typography.reading.fontSize,
    lineHeight: Typography.reading.lineHeight,
  },
});
