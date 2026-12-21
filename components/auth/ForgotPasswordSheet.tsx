import { useEffect, useState } from 'react';
import { Text, TextInput, Pressable, ActivityIndicator, Alert, View } from 'react-native';

import { Fonts } from '@/constants/theme';
import { resetPassword } from '@/services/auth';
import AuthSheet, { AuthSheetColors, authSheetStyles as styles } from '@/components/auth/AuthSheet';

// SVG imports
import MailSentIcon from '@/assets/images/icons/mail_sent.svg';

type ForgotPasswordSheetProps = {
  visible: boolean;
  onClose: () => void;
};

export default function ForgotPasswordSheet({ visible, onClose }: ForgotPasswordSheetProps) {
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
    <AuthSheet
      visible={visible}
      onClose={onClose}
      title="Forgot password?"
      subtitle="No problem. Enter your Email address to receive a link to reset your password."
    >
      {sent ? (
        <>
          <MailSentIcon width={32} height={32} />

          <Text style={[styles.messageTitle, { marginTop: 16, fontFamily: Fonts.sansSemiBold }]}>
            Check your email!
          </Text>

          <Text style={[styles.messageText, { fontFamily: Fonts.sansMedium }]}>
            If you have an account, you should receive an Email shortly with a link to reset your
            password.
          </Text>

          <Pressable
            onPress={onClose}
            style={({ pressed }) => [styles.button, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Text style={[styles.buttonText, { fontFamily: Fonts.sansSemiBold }]}>
              Back to log in
            </Text>
          </Pressable>

          <View style={styles.linkRow}>
            <Text style={[styles.linkText, { fontFamily: Fonts.sansMedium }]}>
              Didn’t receive it?
            </Text>
            <Pressable onPress={sendLink} disabled={loading} hitSlop={8}>
              {({ pressed }) => (
                <Text
                  style={[
                    styles.linkText,
                    { fontFamily: Fonts.sansBold, opacity: pressed || loading ? 0.6 : 1 },
                  ]}
                >
                  Resend Email
                </Text>
              )}
            </Pressable>
          </View>
        </>
      ) : (
        <>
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
              <ActivityIndicator color={AuthSheetColors.text} />
            ) : (
              <Text style={[styles.buttonText, { fontFamily: Fonts.sansSemiBold }]}>
                Send me the link
              </Text>
            )}
          </Pressable>
        </>
      )}
    </AuthSheet>
  );
}
