import { useEffect, useState } from 'react';
import { Text, TextInput, Pressable, ActivityIndicator, Alert } from 'react-native';

import { Fonts } from '@/constants/theme';
import { completePasswordReset } from '@/services/auth';
import AuthSheet, { AuthSheetColors, authSheetStyles as styles } from '@/components/auth/AuthSheet';

type SetNewPasswordSheetProps = {
  visible: boolean;
  // Tokens carried by the link in the reset email. Missing tokens mean the link is no good.
  accessToken?: string;
  refreshToken?: string;
  // Called when the person leaves without finishing (close button, "Back to log in")
  onClose: () => void;
  // Called once the password is saved and the person is signed in
  onContinue: () => void;
  // Called from the expired state to request a fresh link
  onSendNewLink: () => void;
};

type Step = 'form' | 'success' | 'expired';

export default function SetNewPasswordSheet({
  visible,
  accessToken,
  refreshToken,
  onClose,
  onContinue,
  onSendNewLink,
}: SetNewPasswordSheetProps) {
  const linkUsable = !!accessToken && !!refreshToken;

  const [step, setStep] = useState<Step>(linkUsable ? 'form' : 'expired');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  // A new link starts the sheet over
  useEffect(() => {
    setStep(linkUsable ? 'form' : 'expired');
    setPassword('');
    setConfirmPassword('');
    setLoading(false);
  }, [linkUsable, accessToken, refreshToken]);

  const savePassword = async () => {
    if (!password || !confirmPassword) {
      Alert.alert('Error', 'Please enter your new password twice');
      return;
    }

    if (password.length < 6) {
      Alert.alert('Error', 'Password must be at least 6 characters');
      return;
    }

    if (password !== confirmPassword) {
      Alert.alert('Error', 'Passwords do not match');
      return;
    }

    if (!accessToken || !refreshToken) {
      setStep('expired');
      return;
    }

    setLoading(true);

    try {
      const result = await completePasswordReset(accessToken, refreshToken, password);

      if (result.status === 'success') {
        setStep('success');
      } else if (result.status === 'expired') {
        setStep('expired');
      } else {
        Alert.alert('Error', result.error.message);
      }
    } finally {
      setLoading(false);
    }
  };

  // Once the password is saved the person is signed in, so closing also goes into the app
  const handleClose = step === 'success' ? onContinue : onClose;

  return (
    <AuthSheet
      visible={visible}
      onClose={handleClose}
      title="Set a new password"
      subtitle={step === 'form' ? 'Choose a new password for your account.' : undefined}
    >
      {step === 'form' && (
        <>
          <TextInput
            style={[styles.input, { fontFamily: Fonts.sansMedium }]}
            placeholder="New password"
            placeholderTextColor="#FFFFFF"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
            textContentType="newPassword"
            editable={!loading}
          />

          <TextInput
            style={[styles.input, styles.inputSpacing, { fontFamily: Fonts.sansMedium }]}
            placeholder="Confirm new password"
            placeholderTextColor="#FFFFFF"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            onSubmitEditing={savePassword}
            returnKeyType="done"
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
            textContentType="newPassword"
            editable={!loading}
          />

          <Pressable
            onPress={savePassword}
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
                Save new password
              </Text>
            )}
          </Pressable>
        </>
      )}

      {step === 'success' && (
        <>
          {/* 48pt gap: the message sits where it does on the "Check your email!" sheet, without an icon */}
          <Text style={[styles.messageTitle, { marginTop: 48, fontFamily: Fonts.sansSemiBold }]}>
            Password updated
          </Text>

          <Text style={[styles.messageText, { fontFamily: Fonts.sansMedium }]}>
            You’re signed in and ready to continue your journey.
          </Text>

          <Pressable
            onPress={onContinue}
            style={({ pressed }) => [styles.button, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Text style={[styles.buttonText, { fontFamily: Fonts.sansSemiBold }]}>Continue</Text>
          </Pressable>
        </>
      )}

      {step === 'expired' && (
        <>
          <Text style={[styles.messageTitle, { marginTop: 48, fontFamily: Fonts.sansSemiBold }]}>
            This link has expired
          </Text>

          <Text style={[styles.messageText, { fontFamily: Fonts.sansMedium }]}>
            Reset links only work once and for a limited time. Send yourself a new one to continue.
          </Text>

          <Pressable
            onPress={onSendNewLink}
            style={({ pressed }) => [styles.button, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Text style={[styles.buttonText, { fontFamily: Fonts.sansSemiBold }]}>
              Send a new link
            </Text>
          </Pressable>

          <Pressable onPress={onClose} hitSlop={8} style={styles.linkRow}>
            {({ pressed }) => (
              <Text
                style={[styles.linkText, { fontFamily: Fonts.sansBold, opacity: pressed ? 0.6 : 1 }]}
              >
                Back to log in
              </Text>
            )}
          </Pressable>
        </>
      )}
    </AuthSheet>
  );
}
