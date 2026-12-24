import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Alert,
  ScrollView,
  Modal,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';

import { Fonts, Spacing } from '@/constants/theme';
import { getUserName, getUserId } from '@/services/storage';
import { signOut, deleteAccount } from '@/services/auth';
import { getJournalEntries, JournalEntry } from '@/services/journal';
import SignupModal from '@/components/SignupModal';
import { VoicesSection, VoicesLoadingCard } from '@/components/profile';
import { getTotalVoicesCount } from '@/utils/traditionAnalytics';
import {
  forgetVoicesCard,
  knownVoicesCardHeight,
  lastLoadedEntries,
  readVoicesCardHeight,
  rememberLoadedEntries,
  rememberVoicesCardHeight,
} from '@/services/voicesCard';
import { loadMemory } from '@/services/memory';
import RowOpenIcon from '@/assets/images/icons/row_open.svg';

// Profile-specific colors from Figma
const ProfileColors = {
  backgroundGradient: {
    top: '#66BAB7',
    bottom: '#A5DEE4',
  },
  cardGradient: {
    top: 'rgba(255, 255, 255, 0.88)',
    bottom: 'rgba(255, 255, 255, 0.64)',
  },
  text: '#282621',
  inputDark: 'rgba(40, 38, 33, 0.48)',
  inputLight: 'rgba(40, 38, 33, 0.08)',
  inputWhite: 'rgba(255, 255, 255, 0.72)',
};

// Close button icon component
function CloseIcon({ color = '#282621' }: { color?: string }) {
  return (
    <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
      <Path
        d="M12 4L4 12M4 4L12 12"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export default function ProfileScreen() {
  const [userName, setUserName] = useState<string | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [showSignupModal, setShowSignupModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  // While the voices are being gathered, a placeholder holds the card's place
  // at the height the card last had, so nothing below it moves (PAN-67).
  const [voicesLoading, setVoicesLoading] = useState(true);
  const [placeholderHeight, setPlaceholderHeight] = useState<number | null>(knownVoicesCardHeight());
  // The card's height is remembered once per load, before the person can
  // change the time period and make it shorter.
  const heightRememberedRef = useRef(false);
  // Nothing is drawn until the page knows who is signed in and, for a signed-in
  // person, how much room the voices need. Drawing sooner showed the page one
  // way and then another.
  const [profileChecked, setProfileChecked] = useState(false);
  // "On" or "Paused" on the What Pania remembers row. Blank while it is being
  // looked up and when it cannot be known (no key on this phone, or offline).
  const [rememberingLabel, setRememberingLabel] = useState('');

  const insets = useSafeAreaInsets();
  const fonts = Fonts;

  // The voices are being gathered and the card's size is not known yet (a first
  // visit on this device): the mark turns alone and the rest of the page waits,
  // so nothing has to move when the card arrives.
  const gathering =
    profileChecked && isLoggedIn && voicesLoading && placeholderHeight === null && getTotalVoicesCount(entries) === 0;
  const restOfPage = profileChecked && !gathering;

  const loadProfile = async () => {
    const name = await getUserName();
    const userId = await getUserId();
    setUserName(name);
    setIsLoggedIn(!!userId);

    if (userId) {
      loadMemory().then((memory) => {
        setRememberingLabel(memory.status === 'ready' ? (memory.paused ? 'Paused' : 'On') : '');
      });
    }

    // Load journal entries for voices section
    if (userId) {
      // What was loaded earlier in this visit to the app shows at once.
      const held = lastLoadedEntries(userId);
      if (held) {
        setEntries(held);
        setVoicesLoading(false);
      } else {
        // Also covers signing in on this page: the voices are gathered afresh.
        setVoicesLoading(true);
        setPlaceholderHeight(await readVoicesCardHeight());
      }
      setProfileChecked(true);
      try {
        const { entries: journalEntries, error } = await getJournalEntries();
        if (!error && journalEntries) {
          heightRememberedRef.current = false;
          setEntries(journalEntries);
          rememberLoadedEntries(userId, journalEntries);
          if (getTotalVoicesCount(journalEntries) === 0) rememberVoicesCardHeight(0);
        }
      } catch (e) {
        console.error('Failed to load journal entries:', e);
      }
    }
    setVoicesLoading(false);
    setProfileChecked(true);
  };

  useFocusEffect(
    useCallback(() => {
      loadProfile();
    }, [])
  );

  const handleBack = () => {
    router.back();
  };

  const handleSignupSuccess = () => {
    setShowSignupModal(false);
    loadProfile();
  };

  const handleSignOut = async () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            await signOut();
            forgetVoicesCard();
            router.replace('/welcome');
          },
        },
      ]
    );
  };

  const handleDeleteAccount = () => {
    setShowDeleteModal(true);
  };

  const handleConfirmDelete = async () => {
    setShowDeleteModal(false);
    const { error } = await deleteAccount();
    if (error) {
      Alert.alert('Error', 'Failed to delete account. Please try again.');
    } else {
      forgetVoicesCard();
      router.replace('/welcome');
    }
  };

  return (
    <LinearGradient
      colors={[ProfileColors.backgroundGradient.top, ProfileColors.backgroundGradient.bottom]}
      style={[
        styles.container,
        {
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <SignupModal
        visible={showSignupModal}
        onClose={() => setShowSignupModal(false)}
        onSuccess={handleSignupSuccess}
        mode="profile"
      />

      {/* Delete Account Confirmation Modal */}
      <Modal
        visible={showDeleteModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDeleteModal(false)}
      >
        <Pressable
          style={styles.deleteModalOverlay}
          onPress={() => setShowDeleteModal(false)}
        >
          <Pressable
            style={styles.deleteModalContainer}
            onPress={(e) => e.stopPropagation()}
          >
            <Text
              style={[
                styles.deleteModalTitle,
                { fontFamily: fonts?.serif },
              ]}
            >
              Delete Account?
            </Text>
            <Text
              style={[
                styles.deleteModalMessage,
                { fontFamily: fonts?.sans },
              ]}
            >
              This will permanently delete all your journal entries and account data. This action cannot be undone.
            </Text>
            <View style={styles.deleteModalButtons}>
              <Pressable
                style={({ pressed }) => [
                  styles.deleteModalButton,
                  styles.deleteModalCancelButton,
                  { opacity: pressed ? 0.7 : 1 },
                ]}
                onPress={() => setShowDeleteModal(false)}
              >
                <Text
                  style={[
                    styles.deleteModalButtonText,
                    styles.deleteModalCancelButtonText,
                    { fontFamily: fonts?.sansSemiBold },
                  ]}
                >
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.deleteModalButton,
                  styles.deleteModalDeleteButton,
                  { opacity: pressed ? 0.7 : 1 },
                ]}
                onPress={handleConfirmDelete}
              >
                <Text
                  style={[
                    styles.deleteModalButtonText,
                    styles.deleteModalDeleteButtonText,
                    { fontFamily: fonts?.sansSemiBold },
                  ]}
                >
                  Delete Account
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Header */}
      <View style={styles.header}>
        <Text
          style={[
            styles.title,
            {
              color: ProfileColors.text,
              fontFamily: fonts?.serif,
            },
          ]}
        >
          My Profile
        </Text>

        {/* Close Button */}
        <Pressable
          onPress={handleBack}
          style={({ pressed }) => [
            styles.closeButton,
            { opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <LinearGradient
            colors={[ProfileColors.cardGradient.top, ProfileColors.cardGradient.bottom]}
            style={styles.closeButtonGradient}
          >
            <CloseIcon color={ProfileColors.text} />
          </LinearGradient>
        </Pressable>
      </View>

      {/* Content */}
      <ScrollView
        style={styles.content}
        contentContainerStyle={[styles.scrollContent, gathering && styles.scrollContentGathering]}
        showsVerticalScrollIndicator={false}
      >
        {/* Voices Section */}
        {!profileChecked ? null : gathering ? (
          <VoicesLoadingCard />
        ) : getTotalVoicesCount(entries) > 0 ? (
          <View
            onLayout={(event) => {
              if (heightRememberedRef.current) return;
              heightRememberedRef.current = true;
              rememberVoicesCardHeight(event.nativeEvent.layout.height);
            }}
          >
            <VoicesSection entries={entries} />
          </View>
        ) : isLoggedIn && voicesLoading && placeholderHeight ? (
          <VoicesLoadingCard height={placeholderHeight} />
        ) : null}

        {/* What Pania remembers: one row that opens its own page.
            Figma: "App: decisions", "What Pania remembers: options (draft by
            Claude)", frame 1 "Profile page, one new row". */}
        {restOfPage && isLoggedIn && (
          <Pressable
            onPress={() => router.push('/remembers')}
            accessibilityRole="button"
            accessibilityLabel={`What Pania remembers${rememberingLabel ? `, ${rememberingLabel}` : ''}`}
            style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
          >
            <LinearGradient
              colors={['rgba(255, 255, 255, 0.70)', 'rgba(255, 255, 255, 0.51)']}
              style={styles.remembersRow}
            >
              <Text style={[styles.remembersLabel, { fontFamily: fonts?.serif }]}>What Pania remembers</Text>
              <Text style={[styles.remembersState, { fontFamily: fonts?.sansMedium }]}>{rememberingLabel}</Text>
              <View style={styles.remembersChevron}>
                <RowOpenIcon width={16} height={16} />
              </View>
            </LinearGradient>
          </Pressable>
        )}

        {/* Personal Information Section */}
        {restOfPage && (
        <LinearGradient
          colors={[ProfileColors.cardGradient.top, ProfileColors.cardGradient.bottom]}
          style={styles.card}
        >
          <Text
            style={[
              styles.sectionTitle,
              {
                color: ProfileColors.text,
                fontFamily: fonts?.serif,
              },
            ]}
          >
            Personal Information
          </Text>

          {/* Name field */}
          <View style={styles.fieldContainer}>
            <Text
              style={[
                styles.fieldLabel,
                {
                  color: ProfileColors.text,
                  fontFamily: fonts?.sansMedium,
                },
              ]}
            >
              Name
            </Text>
            <View style={[styles.inputField, styles.inputFieldDark]}>
              <Text
                style={[
                  styles.inputText,
                  styles.inputTextLight,
                  { fontFamily: fonts?.sansMedium },
                ]}
              >
                {userName || 'Not set'}
              </Text>
            </View>
          </View>

          {/* Sign up/Login or Sign out button */}
          {isLoggedIn ? (
            <>
              <Pressable
                onPress={handleSignOut}
                style={({ pressed }) => [
                  styles.inputField,
                  styles.inputFieldWhite,
                  { opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <Text
                  style={[
                    styles.buttonText,
                    {
                      color: ProfileColors.text,
                      fontFamily: fonts?.sansSemiBold,
                    },
                  ]}
                >
                  Sign out
                </Text>
              </Pressable>

              {/* Delete Account */}
              <Pressable
                onPress={handleDeleteAccount}
                style={({ pressed }) => [
                  styles.deleteAccountButton,
                  { opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <Text
                  style={[
                    styles.deleteAccountText,
                    { fontFamily: fonts?.sansMedium },
                  ]}
                >
                  Delete Account
                </Text>
              </Pressable>
            </>
          ) : (
            <Pressable
              onPress={() => setShowSignupModal(true)}
              style={({ pressed }) => [
                styles.inputField,
                styles.inputFieldWhite,
                { opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  {
                    color: ProfileColors.text,
                    fontFamily: fonts?.sansSemiBold,
                  },
                ]}
              >
                Sign up/Login
              </Text>
            </Pressable>
          )}
        </LinearGradient>
        )}

        {/* Legal Links */}
        {restOfPage && (
        <View style={styles.legalLinks}>
          <Pressable
            onPress={() => Linking.openURL('https://pania.world/privacy-policy')}
            style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
          >
            <Text
              style={[
                styles.legalLinkText,
                { fontFamily: fonts?.sansMedium },
              ]}
            >
              Privacy Policy
            </Text>
          </Pressable>
          <Text style={[styles.legalSeparator, { fontFamily: fonts?.sans }]}>
            &middot;
          </Text>
          <Pressable
            onPress={() => Linking.openURL('https://pania.world/terms-of-service')}
            style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
          >
            <Text
              style={[
                styles.legalLinkText,
                { fontFamily: fonts?.sansMedium },
              ]}
            >
              Terms of Service
            </Text>
          </Pressable>
        </View>
        )}
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  title: {
    fontSize: 24,
    lineHeight: 29,
  },
  closeButton: {
    width: 32,
    height: 32,
    borderRadius: 24,
    overflow: 'hidden',
  },
  closeButtonGradient: {
    width: 32,
    height: 32,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xl,
    gap: Spacing.md,
  },
  scrollContentGathering: {
    flexGrow: 1,
  },
  card: {
    padding: Spacing.lg,
    borderRadius: 24,
    overflow: 'hidden',
  },
  remembersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 24,
    paddingVertical: 20,
    borderRadius: 24,
    overflow: 'hidden',
  },
  remembersLabel: {
    flex: 1,
    fontSize: 16,
    lineHeight: 20,
    color: ProfileColors.text,
  },
  remembersState: {
    fontSize: 14,
    lineHeight: 18.9,
    color: 'rgba(40, 38, 33, 0.6)',
  },
  remembersChevron: {
    transform: [{ rotate: '-90deg' }],
  },
  sectionTitle: {
    fontSize: 20,
    lineHeight: 25,
    marginBottom: Spacing.lg,
  },
  fieldContainer: {
    marginBottom: Spacing.md,
  },
  fieldLabel: {
    fontSize: 14,
    lineHeight: 17.5,
    marginBottom: Spacing.sm,
  },
  inputField: {
    height: 48,
    borderRadius: 64,
    paddingHorizontal: Spacing.md,
    justifyContent: 'center',
  },
  inputFieldDark: {
    backgroundColor: ProfileColors.inputDark,
  },
  inputFieldLight: {
    backgroundColor: ProfileColors.inputLight,
  },
  inputFieldWhite: {
    backgroundColor: ProfileColors.inputWhite,
    alignItems: 'center',
  },
  inputText: {
    fontSize: 16,
    lineHeight: 21.6,
  },
  inputTextLight: {
    color: '#FFFFFF',
  },
  inputTextDark: {
    color: ProfileColors.text,
  },
  buttonText: {
    fontSize: 16,
    lineHeight: 21.6,
    textAlign: 'center',
  },
  deleteAccountButton: {
    marginTop: Spacing.md,
    alignItems: 'center',
    paddingVertical: Spacing.sm,
  },
  deleteAccountText: {
    fontSize: 14,
    lineHeight: 17.5,
    color: '#D63B2B',
    textDecorationLine: 'underline',
  },
  deleteModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
  },
  deleteModalContainer: {
    width: '100%',
    maxWidth: 300,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderRadius: 16,
    padding: Spacing.lg,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  deleteModalTitle: {
    fontSize: 20,
    lineHeight: 25,
    textAlign: 'center',
    color: '#282621',
    marginBottom: Spacing.sm,
  },
  deleteModalMessage: {
    fontSize: 14,
    lineHeight: 18.9,
    textAlign: 'center',
    color: 'rgba(40, 38, 33, 0.64)',
    marginBottom: Spacing.lg,
  },
  deleteModalButtons: {
    gap: 10,
  },
  deleteModalButton: {
    height: 48,
    borderRadius: 100,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deleteModalCancelButton: {
    backgroundColor: 'rgba(120, 120, 128, 0.16)',
  },
  deleteModalDeleteButton: {
    backgroundColor: 'rgba(214, 59, 43, 0.16)',
  },
  deleteModalButtonText: {
    fontSize: 17,
    lineHeight: 22,
    textAlign: 'center',
  },
  deleteModalCancelButtonText: {
    color: '#000000',
  },
  deleteModalDeleteButtonText: {
    color: '#D63B2B',
  },
  legalLinks: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: Spacing.md,
  },
  legalLinkText: {
    fontSize: 13,
    lineHeight: 17,
    color: 'rgba(40, 38, 33, 0.5)',
  },
  legalSeparator: {
    fontSize: 13,
    lineHeight: 17,
    color: 'rgba(40, 38, 33, 0.3)',
    marginHorizontal: Spacing.sm,
  },
});
