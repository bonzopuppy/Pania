import { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TextInput,
  Pressable,
  ActivityIndicator,
  Alert,
  ScrollView,
} from 'react-native';
import Reanimated, { SlideInDown } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Fonts } from '@/constants/theme';
import { resetPassword } from '@/services/auth';

// SVG imports
import CloseIcon from '@/assets/images/icons/close_icon.svg';
import MailSentIcon from '@/assets/images/icons/mail_sent.svg';

// Figma design colors - same as other auth screens
const FigmaColors = {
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

type ForgotPasswordSheetProps = {
  visible: boolean;
  onClose: () => void;
};

export default function ForgotPasswordSheet({ visible, onClose }: ForgotPasswordSheetProps) {
  const insets = useSafeAreaInsets();

  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  // Start from the empty form every time the sheet opens
  useEffect(() => {
    if (visible) {
      setEmail('');
      setSent(false);
      setLoading(false);
    }
  }, [visible]);

  const sendLink = async () => {
    const trimmedEmail = email.trim();

    if (!trimmedEmail) {
      Alert.alert('Error', 'Please enter your email');
      return;
    }

    setLoading(true);

    try {
      const result = await resetPassword(trimmedEmail);

      if (result.error) {
        Alert.alert('Error', result.error.message);
      } else {
        setSent(true);
      }
    } finally {
      setLoading(false);
    }
  };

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
        colors={[FigmaColors.scrimTop, FigmaColors.scrimBottom]}
        style={StyleSheet.absoluteFill}
      />
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

      <Reanimated.View entering={SlideInDown.duration(300)} style={styles.sheet}>
        <LinearGradient
          colors={[FigmaColors.gradientTop, FigmaColors.gradientBottom]}
          style={StyleSheet.absoluteFill}
        />

        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets={true}
          bounces={false}
        >
          {/* Title */}
          <Text style={[styles.title, { fontFamily: Fonts.serif }]}>
            Forgot password?
          </Text>

          {/* Subtitle */}
          <Text style={[styles.subtitle, { fontFamily: Fonts.sansMedium }]}>
            No problem. Enter your Email address to receive a link to reset your password.
          </Text>

          {sent ? (
            <View style={styles.body}>
              <MailSentIcon width={32} height={32} />

              <Text style={[styles.sentTitle, { fontFamily: Fonts.sansSemiBold }]}>
                Check your email!
              </Text>

              <Text style={[styles.sentText, { fontFamily: Fonts.sansMedium }]}>
                If you have an account, you should receive an Email shortly with a link to reset
                your password.
              </Text>

              <Pressable
                onPress={onClose}
                style={({ pressed }) => [styles.button, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Text style={[styles.buttonText, { fontFamily: Fonts.sansSemiBold }]}>
                  Back to log in
                </Text>
              </Pressable>

              <View style={styles.resendContainer}>
                <Text style={[styles.resendText, { fontFamily: Fonts.sansMedium }]}>
                  Didn’t receive it?
                </Text>
                <Pressable onPress={sendLink} disabled={loading} hitSlop={8}>
                  {({ pressed }) => (
                    <Text
                      style={[
                        styles.resendText,
                        { fontFamily: Fonts.sansBold, opacity: pressed || loading ? 0.6 : 1 },
                      ]}
                    >
                      Resend Email
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.body}>
              <TextInput
                style={[styles.input, { fontFamily: Fonts.sansMedium }]}
                placeholder="Email"
                placeholderTextColor="#FFFFFF"
                value={email}
                onChangeText={setEmail}
                onSubmitEditing={sendLink}
                returnKeyType="send"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                editable={!loading}
              />

              <Pressable
                onPress={sendLink}
                disabled={loading}
                style={({ pressed }) => [
                  styles.button,
                  loading && styles.buttonDisabled,
                  { opacity: pressed ? 0.7 : 1 },
                ]}
              >
                {loading ? (
                  <ActivityIndicator color={FigmaColors.text} />
                ) : (
                  <Text style={[styles.buttonText, { fontFamily: Fonts.sansSemiBold }]}>
                    Send me the link
                  </Text>
                )}
              </Pressable>
            </View>
          )}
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
              colors={[FigmaColors.closeTop, FigmaColors.closeBottom]}
              style={[styles.closeButtonCircle, { opacity: pressed ? 0.7 : 1 }]}
            >
              <CloseIcon width={12} height={12} stroke={FigmaColors.text} />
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
  title: {
    fontSize: 40,
    lineHeight: 48,
    fontWeight: '400',
    color: FigmaColors.text,
    textAlign: 'center',
  },
  subtitle: {
    width: '100%',
    maxWidth: 345,
    marginTop: 16,
    fontSize: 16,
    lineHeight: 21.6,
    color: FigmaColors.text,
    textAlign: 'center',
  },
  body: {
    width: '100%',
    alignItems: 'center',
    marginTop: 112,
  },
  input: {
    width: '100%',
    maxWidth: 313,
    backgroundColor: FigmaColors.inputBackground,
    borderRadius: 64,
    height: 48,
    paddingHorizontal: 16,
    fontSize: 16,
    color: FigmaColors.inputText,
  },
  button: {
    width: '100%',
    maxWidth: 313,
    backgroundColor: FigmaColors.buttonBackground,
    borderRadius: 64,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
  },
  buttonText: {
    fontSize: 16,
    lineHeight: 21.6,
    color: FigmaColors.text,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  sentTitle: {
    marginTop: 16,
    fontSize: 20,
    lineHeight: 27,
    color: FigmaColors.text,
    textAlign: 'center',
  },
  sentText: {
    width: '100%',
    maxWidth: 345,
    marginTop: 16,
    fontSize: 14,
    lineHeight: 18.9,
    color: FigmaColors.text,
    textAlign: 'center',
  },
  resendContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
    marginTop: 24,
  },
  resendText: {
    fontSize: 14,
    color: FigmaColors.text,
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
