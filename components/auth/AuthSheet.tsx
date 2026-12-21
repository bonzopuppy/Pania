import { ReactNode } from 'react';
import { View, Text, StyleSheet, Modal, Pressable, ScrollView } from 'react-native';
import Reanimated, { SlideInDown } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Fonts } from '@/constants/theme';

// SVG imports
import CloseIcon from '@/assets/images/icons/close_icon.svg';

// Figma design colors - same as other auth screens
export const AuthSheetColors = {
  gradientTop: '#FC9F4D',
  gradientBottom: '#FAD689',
  scrimTop: 'rgba(40, 38, 33, 0.92)', // #282621 at 92%
  scrimBottom: 'rgba(82, 67, 61, 0.92)', // #52433D at 92%
  closeTop: 'rgba(255, 255, 255, 0.7)',
  closeBottom: 'rgba(255, 255, 255, 0.51)',
  text: '#282621',
  buttonBackground: 'rgba(255, 255, 255, 0.72)',
  inputBackground: 'rgba(40, 38, 33, 0.48)', // #282621 at 48%
  inputText: '#FFFFFF',
};

// The Figma frame is 852pt tall and the sheet is 726pt, leaving 126pt above it.
const SHEET_TOP_GAP = 126;

type AuthSheetProps = {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
};

/**
 * The slide-up sheet shared by the forgot-password and set-new-password flows:
 * dark scrim, gradient sheet, close button, serif title and optional subtitle.
 * Children start 336pt from the top of the sheet, as in the Figma frames.
 */
export default function AuthSheet({ visible, onClose, title, subtitle, children }: AuthSheetProps) {
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {/* Dark scrim over the sign-in screen */}
      <LinearGradient
        colors={[AuthSheetColors.scrimTop, AuthSheetColors.scrimBottom]}
        style={StyleSheet.absoluteFill}
      />
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

      <Reanimated.View entering={SlideInDown.duration(300)} style={styles.sheet}>
        <LinearGradient
          colors={[AuthSheetColors.gradientTop, AuthSheetColors.gradientBottom]}
          style={StyleSheet.absoluteFill}
        />

        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets={true}
          bounces={false}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { fontFamily: Fonts.serif }]}>{title}</Text>
            {subtitle ? (
              <Text style={[styles.subtitle, { fontFamily: Fonts.sansMedium }]}>{subtitle}</Text>
            ) : null}
          </View>

          <View style={styles.body}>{children}</View>
        </ScrollView>

        {/* Close Button */}
        <Pressable
          onPress={onClose}
          style={styles.closeButton}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          {({ pressed }) => (
            <LinearGradient
              colors={[AuthSheetColors.closeTop, AuthSheetColors.closeBottom]}
              style={[styles.closeButtonCircle, { opacity: pressed ? 0.7 : 1 }]}
            >
              <CloseIcon width={12} height={12} stroke={AuthSheetColors.text} />
            </LinearGradient>
          )}
        </Pressable>
      </Reanimated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    top: SHEET_TOP_GAP,
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    paddingTop: 117,
    paddingHorizontal: 24,
  },
  // Title (48) + gap (16) + two subtitle lines (44) = 108pt in Figma
  header: {
    width: '100%',
    minHeight: 108,
    alignItems: 'center',
  },
  title: {
    fontSize: 40,
    lineHeight: 48,
    fontWeight: '400',
    color: AuthSheetColors.text,
    textAlign: 'center',
  },
  subtitle: {
    width: '100%',
    maxWidth: 345,
    marginTop: 16,
    fontSize: 16,
    lineHeight: 21.6,
    color: AuthSheetColors.text,
    textAlign: 'center',
  },
  body: {
    width: '100%',
    alignItems: 'center',
    marginTop: 111,
  },
  closeButton: {
    position: 'absolute',
    top: 24,
    right: 24,
  },
  closeButtonCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

// Content styles shared by the sheets' forms and messages
export const authSheetStyles = StyleSheet.create({
  input: {
    width: '100%',
    maxWidth: 313,
    backgroundColor: AuthSheetColors.inputBackground,
    borderRadius: 64,
    height: 48,
    paddingHorizontal: 16,
    fontSize: 16,
    color: AuthSheetColors.inputText,
  },
  inputSpacing: {
    marginTop: 16,
  },
  button: {
    width: '100%',
    maxWidth: 313,
    backgroundColor: AuthSheetColors.buttonBackground,
    borderRadius: 64,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
  },
  buttonText: {
    fontSize: 16,
    lineHeight: 21.6,
    color: AuthSheetColors.text,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  messageTitle: {
    fontSize: 20,
    lineHeight: 27,
    color: AuthSheetColors.text,
    textAlign: 'center',
  },
  messageText: {
    width: '100%',
    maxWidth: 345,
    marginTop: 16,
    fontSize: 14,
    lineHeight: 18.9,
    color: AuthSheetColors.text,
    textAlign: 'center',
  },
  linkRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
    marginTop: 24,
  },
  linkText: {
    fontSize: 14,
    color: AuthSheetColors.text,
  },
});
