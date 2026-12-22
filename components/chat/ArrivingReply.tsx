import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { Fonts, Typography } from '@/constants/theme';
import MiniPattern from '@/assets/images/patterns/mini-pattern.svg';
import { companionReplyStyles, COMPANION_REPLY_COLOR } from './ChatBubble';

/**
 * The companion's reply while it is being written (Figma: "Arriving reply - B").
 *
 * Before the first words, the small Pania mark sits where the reply will start.
 * Then the words appear in place in the normal reply style; the newest three
 * arrive pale and settle to full colour. With the system "reduce motion"
 * setting on, words show at full colour as they arrive.
 */

/** Written to by the chat screen as the reply streams in; read here on a timer. */
export interface ArrivingReplySource {
  /** The companion's words so far. Empty while waiting for the first ones. */
  words: string;
  /** True once the whole reply has arrived. */
  complete: boolean;
}

interface ArrivingReplyProps {
  source: ArrivingReplySource;
  /** Called once, when the whole reply is on screen at full colour. */
  onSettled: () => void;
  /** Called when the reply grows taller, so the list can keep it in view. */
  onGrow?: () => void;
}

// Newest word first: 22%, 45%, 70% of the reply colour (#282621), as drawn.
const PALE_COLORS = ['rgba(40, 38, 33, 0.22)', 'rgba(40, 38, 33, 0.45)', 'rgba(40, 38, 33, 0.7)'];

// One step of the reveal. Words come from the network in uneven bursts; showing
// them at a steady pace is what lets each one arrive pale and settle.
const STEP_MS = 50;

export default function ArrivingReply({ source, onSettled, onGrow }: ArrivingReplyProps) {
  const [view, setView] = useState<{ tokens: string[]; shown: number; settle: number; plain: boolean }>({
    tokens: [],
    shown: 0,
    settle: 0,
    plain: false,
  });

  const reduceMotionRef = useRef(false);
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) reduceMotionRef.current = enabled;
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      reduceMotionRef.current = enabled;
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  // The reveal. It reads the source on a timer instead of re-rendering the chat
  // screen for every piece that arrives; only this small component redraws.
  useEffect(() => {
    let text = '';
    let tokens: string[] = [];
    let shown = 0;
    let settle = 0;
    let wasComplete = false;
    let lastDrawn = '';

    const timer = setInterval(() => {
      const plain = reduceMotionRef.current;

      if (source.words !== text || source.complete !== wasComplete) {
        text = source.words;
        wasComplete = source.complete;
        // Each word keeps the space (or line break) after it.
        tokens = text.match(/\S+\s*/g) ?? [];
        // Hold back a last word that may still be mid-way through arriving.
        if (!source.complete && tokens.length > 0 && !/\s$/.test(text)) tokens.pop();
        shown = Math.min(shown, tokens.length);
        settle = 0;
      }

      const waiting = tokens.length - shown;
      if (plain) {
        shown = tokens.length;
      } else if (waiting > 0) {
        // One word a step, more when a burst has left a queue.
        shown += Math.max(1, Math.ceil(waiting / 12));
      } else if (source.complete && settle < PALE_COLORS.length) {
        // Nothing more is coming: let the last pale words settle.
        settle += 1;
      }

      const drawn = `${shown}:${settle}:${plain}:${text.length}`;
      if (drawn !== lastDrawn) {
        lastDrawn = drawn;
        setView({ tokens, shown, settle, plain });
      }

      if (source.complete && shown === tokens.length && (plain || settle >= PALE_COLORS.length)) {
        clearInterval(timer);
        onSettledRef.current();
      }
    }, STEP_MS);

    return () => clearInterval(timer);
  }, [source]);

  const heightRef = useRef(0);
  const handleLayout = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    if (height > heightRef.current) onGrow?.();
    heightRef.current = height;
  };

  const { tokens, shown, settle, plain } = view;

  if (shown === 0) {
    return (
      <View style={[companionReplyStyles.container, styles.waiting]} onLayout={handleLayout}>
        <MiniPattern width={16} height={16} />
      </View>
    );
  }

  const paleCount = plain ? 0 : Math.max(0, Math.min(PALE_COLORS.length - settle, shown));
  const firstPale = shown - paleCount;

  return (
    <View style={companionReplyStyles.container} onLayout={handleLayout}>
      <Text style={[companionReplyStyles.text, { color: COMPANION_REPLY_COLOR, fontFamily: Fonts?.sans }]}>
        {tokens.slice(0, firstPale).join('')}
        {tokens.slice(firstPale, shown).map((token, offset) => {
          const age = shown - 1 - (firstPale + offset) + settle;
          return (
            <Text key={firstPale + offset} style={{ color: PALE_COLORS[age] }}>
              {token}
            </Text>
          );
        })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // The mark takes the room of the reply's first line, so the first words
  // appear in its place without moving anything.
  waiting: {
    height: Typography.reading.lineHeight + (StyleSheet.flatten(companionReplyStyles.text).marginBottom as number),
    paddingTop: 4,
  },
});
