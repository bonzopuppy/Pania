import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Fonts } from '@/constants/theme';
import MiniPattern from '@/assets/images/patterns/mini-pattern.svg';

// Figma: Pania file, "App: decisions", "Profile page while voices load:
// options (draft by Claude)", option C "The mark with a few words" (chosen).

// One slow turn of the mark. The design says only that it turns slowly; this
// pace is a first setting, not something drawn.
const TURN_MS = 6000;

interface VoicesLoadingCardProps {
  /**
   * The height the Voices card had the last time it was shown, so nothing below
   * it moves. Left out when that is not known yet: the mark and its words then
   * stand alone in the middle of the page, with no card, and the page shows
   * nothing else until the voices arrive. That bare form is not drawn in Figma.
   */
  height?: number;
}

/**
 * Holds the Voices card's place on the profile page while the voices are being
 * gathered (PAN-67). The small Pania mark turns over one line of words. With
 * the system "reduce motion" setting on, the mark stays still.
 */
export default function VoicesLoadingCard({ height }: VoicesLoadingCardProps) {
  const turn = useRef(new Animated.Value(0)).current;
  const [still, setStill] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setStill(enabled);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: TURN_MS, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [still, turn]);

  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  if (height === undefined) {
    return (
      <View style={styles.bare} accessible accessibilityRole="progressbar" accessibilityLabel="Gathering your voices">
        <Animated.View style={{ transform: [{ rotate }] }}>
          <MiniPattern width={32} height={32} color="#282621" />
        </Animated.View>
        <Text style={[styles.words, { fontFamily: Fonts.sansMedium }]}>Gathering your voices</Text>
      </View>
    );
  }

  return (
    <LinearGradient
      colors={['rgba(255, 255, 255, 0.88)', 'rgba(255, 255, 255, 0.64)']}
      style={[styles.card, { height }]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Gathering your voices"
    >
      <Animated.View style={{ transform: [{ rotate }] }}>
        <MiniPattern width={32} height={32} color="#282621" />
      </Animated.View>
      <Text style={[styles.words, { fontFamily: Fonts.sansMedium }]}>Gathering your voices</Text>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bare: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: {
    marginTop: 12,
    fontSize: 14,
    lineHeight: 17.5,
    color: 'rgba(40, 38, 33, 0.6)',
  },
});
