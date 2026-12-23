import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  ActivityIndicator,
  Alert,
  useWindowDimensions,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, router } from 'expo-router';

import { Fonts, Typography, Spacing, BorderRadius, Palette } from '@/constants/theme';
import AddIcon from '@/assets/images/icons/add.svg';
import ProfileIcon from '@/assets/images/icons/profile.svg';
import { EncryptionKeyState, setDevKeyOverride, startFreshOnThisDevice } from '@/services/encryption';
import KeyMissingCard from '@/components/journals/KeyMissingCard';

// Fixed colors for journals page (always light background)
const JournalsColors = {
  text: '#282621',
  textSecondary: '#5C554C',
  textMuted: '#9A948C',
  buttonPrimary: '#6B635A',
  buttonText: '#FAF7F3',
};
import { getUserId } from '@/services/storage';
import { getJournalEntries, deleteJournalEntry, getTraditionsPerDay, JournalEntry } from '@/services/journal';
import SignupModal from '@/components/SignupModal';
import { CalendarStrip, JournalEntryCard } from '@/components/journals';

// Sizes used to keep a card's swipe-to-delete button clear of the floating
// new chat button. They mirror the styles of the two buttons.
const NEW_CHAT_BUTTON_SIZE = 48;
const DELETE_BUTTON_SIZE = 48;
const BUTTON_CLEARANCE = Spacing.sm;

export default function JournalsScreen() {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [showSignupModal, setShowSignupModal] = useState(false);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [calendarExpanded, setCalendarExpanded] = useState(false);

  // Where this phone stands with the key to the person's entries. Anything
  // other than 'ready' puts the explaining card above the entries.
  const [keyState, setKeyState] = useState<EncryptionKeyState | null>(null);
  // "More help" has been opened (here, or from "What can I do?" in a conversation).
  const { keyHelp, devKey } = useLocalSearchParams<{ keyHelp?: string; devKey?: string }>();
  const [showKeyHelp, setShowKeyHelp] = useState(keyHelp === '1');
  const [isCheckingKey, setIsCheckingKey] = useState(false);
  const [isStartingFresh, setIsStartingFresh] = useState(false);

  useEffect(() => {
    if (keyHelp === '1') setShowKeyHelp(true);
  }, [keyHelp]);

  // Development builds only: opening pania://journals?devKey=hidden (or
  // =offline, or =normal) shows the screens for a phone without the key. In a
  // release build __DEV__ is false and the link changes nothing.
  useEffect(() => {
    if (!__DEV__ || !devKey) return;
    setDevKeyOverride(
      devKey === 'hidden' ? 'key-hidden' : devKey === 'offline' ? 'key-hidden-offline' : null
    );
    loadEntries({ quiet: true });
  }, [devKey]);

  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const listRef = useRef<FlatList<JournalEntry>>(null);
  const scrollOffset = useRef(0);
  const listHeight = useRef(0);
  const contentHeight = useRef(0);
  const fonts = Fonts;

  // `quiet` reloads without swapping the screen for the loading spinner
  // (used by "Check again", whose own button shows that it is working).
  const loadEntries = async (options?: { quiet?: boolean }) => {
    const userId = await getUserId();
    console.log('Journals: loadEntries called, userId from storage:', userId);
    setIsLoggedIn(!!userId);

    if (userId) {
      if (!options?.quiet) setIsLoading(true);
      try {
        const { entries: journalEntries, error, keyState: loadedKeyState } = await getJournalEntries();
        console.log('Journals: loaded entries count:', journalEntries?.length, 'error:', error?.message);
        if (!error && journalEntries) {
          setEntries(journalEntries);
          setKeyState(loadedKeyState ?? null);
          // Log incomplete entries specifically
          const incompleteCount = journalEntries.filter(e => !e.thinker).length;
          console.log('Journals: incomplete entries (no thinker):', incompleteCount);
        }
      } catch (e) {
        console.error('Failed to load journal entries:', e);
      } finally {
        setIsLoading(false);
      }
    } else {
      setIsLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadEntries();
    }, [])
  );

  const handleSignupSuccess = () => {
    setShowSignupModal(false);
    loadEntries();
  };

  // "Check again": ask afresh whether the key has arrived and reload. When it
  // has, the entries come back readable and the card goes away by itself.
  const handleCheckKeyAgain = async () => {
    if (isCheckingKey || isStartingFresh) return;
    setIsCheckingKey(true);
    try {
      // The check itself can be instant; keep "Checking…" up long enough to
      // be seen, so a tap never looks like it did nothing.
      await Promise.all([
        loadEntries({ quiet: true }),
        new Promise((resolve) => setTimeout(resolve, 700)),
      ]);
    } finally {
      setIsCheckingKey(false);
    }
  };

  const startFresh = async () => {
    setIsStartingFresh(true);
    try {
      const state = await startFreshOnThisDevice();
      if (state === 'ready') {
        setShowKeyHelp(false);
        await loadEntries({ quiet: true });
      } else {
        Alert.alert("Couldn't start fresh", 'Nothing has changed. Please try again in a moment.');
      }
    } catch (e) {
      console.error('Start fresh failed:', e);
      Alert.alert("Couldn't start fresh", 'Nothing has changed. Please try again in a moment.');
    } finally {
      setIsStartingFresh(false);
    }
  };

  // Start fresh is never done on one tap: the person confirms it first.
  const handleStartFresh = () => {
    if (isCheckingKey || isStartingFresh) return;
    Alert.alert(
      'Start fresh on this phone?',
      "New entries will be saved from now on. Your earlier entries stay where they are, and still can't be shown on this phone unless their key turns up.",
      [
        { text: 'Not now', style: 'cancel' },
        { text: 'Start fresh', onPress: startFresh },
      ]
    );
  };

  const handleOpenProfile = () => {
    router.push('/profile');
  };

  const handleNewChat = () => {
    // Navigate to chat - the chat screen will start fresh
    router.push('/chat');
  };

  const handleDeleteEntry = async (entry: JournalEntry) => {
    const { error } = await deleteJournalEntry(entry.id);
    if (error) {
      console.error('Failed to delete journal entry:', error);
      return;
    }
    setEntries((prev) => prev.filter((e) => e.id !== entry.id));
  };

  // Calculate entries per day for calendar dots
  const entriesPerDay = useMemo(() => {
    const map: Record<string, number> = {};
    entries.forEach((entry) => {
      const dateKey = new Date(entry.created_at).toISOString().split('T')[0];
      map[dateKey] = (map[dateKey] || 0) + 1;
    });
    return map;
  }, [entries]);

  // Calculate traditions per day for colored calendar dots
  const traditionsPerDay = useMemo(() => {
    return getTraditionsPerDay(entries);
  }, [entries]);

  // Filter entries by selected date
  const filteredEntries = useMemo(() => {
    const selectedDateKey = selectedDate.toISOString().split('T')[0];
    return entries.filter((entry) => {
      const entryDateKey = new Date(entry.created_at).toISOString().split('T')[0];
      return entryDateKey === selectedDateKey;
    });
  }, [entries, selectedDate]);

  // Format selected date for display
  const formatSelectedDate = (): string => {
    const today = new Date();
    const isToday =
      selectedDate.getDate() === today.getDate() &&
      selectedDate.getMonth() === today.getMonth() &&
      selectedDate.getFullYear() === today.getFullYear();

    if (isToday) {
      return 'Today';
    }

    return selectedDate.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
  };

  // When a card is swiped open and its delete button would land on the
  // floating new chat button, scroll the list up just enough to separate them.
  const handleSwipeOpen = (card: View | null) => {
    card?.measureInWindow((_x, y, _width, height) => {
      // The delete button is centred on the card (the card has a bottom margin).
      const deleteCenter = y + (height - Spacing.md) / 2;
      const deleteTop = deleteCenter - DELETE_BUTTON_SIZE / 2;
      const deleteBottom = deleteCenter + DELETE_BUTTON_SIZE / 2;
      const newChatBottom = windowHeight - insets.bottom - Spacing.lg;
      const newChatTop = newChatBottom - NEW_CHAT_BUTTON_SIZE;

      if (deleteTop >= newChatBottom + BUTTON_CLEARANCE) return;
      const needed = deleteBottom + BUTTON_CLEARANCE - newChatTop;
      if (needed <= 0) return;

      const maxOffset = Math.max(0, contentHeight.current - listHeight.current);
      const target = Math.min(scrollOffset.current + needed, maxOffset);
      if (target > scrollOffset.current) {
        listRef.current?.scrollToOffset({ offset: target, animated: true });
      }
    });
  };

  const renderEntry = ({ item }: { item: JournalEntry }) => (
    <JournalEntryCard entry={item} onDelete={handleDeleteEntry} onSwipeOpen={handleSwipeOpen} />
  );

  // The card that explains why earlier entries cannot be shown. It sits above
  // the entries and scrolls with them.
  const showKeyCard = isLoggedIn && !isLoading && (keyState === 'key-missing' || keyState === 'unverified');

  const renderEmptyState = () => {
    if (!isLoggedIn) {
      return (
        <View style={styles.emptyContainer}>
          <Text
            style={[
              styles.emptyTitle,
              {
                color: JournalsColors.text,
                fontFamily: fonts?.serif,
              },
            ]}
          >
            Your journal awaits
          </Text>
          <Text
            style={[
              styles.emptySubtitle,
              {
                color: JournalsColors.textSecondary,
                fontFamily: fonts?.sans,
              },
            ]}
          >
            Sign up to save your reflections and revisit the wisdom that speaks to you.
          </Text>
          <Pressable
            onPress={() => setShowSignupModal(true)}
            style={({ pressed }) => [
              styles.signupButton,
              {
                backgroundColor: JournalsColors.buttonPrimary,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.signupButtonText,
                {
                  color: JournalsColors.buttonText,
                  fontFamily: fonts?.sans,
                },
              ]}
            >
              Sign up
            </Text>
          </Pressable>
        </View>
      );
    }

    return (
      <View style={styles.emptyContainer}>
        <Text
          style={[
            styles.emptyTitle,
            {
              color: JournalsColors.text,
              fontFamily: fonts?.serif,
            },
          ]}
        >
          No entries for{'\n'}{formatSelectedDate()}
        </Text>
        <Text
          style={[
            styles.emptySubtitle,
            {
              color: JournalsColors.textSecondary,
              fontFamily: fonts?.sans,
            },
          ]}
        >
          Complete a reflection to start your journal.
        </Text>
      </View>
    );
  };

  return (
    <LinearGradient
      colors={[Palette.journalsGradient.top, Palette.journalsGradient.bottom]}
      style={[
        styles.container,
        {
          paddingTop: insets.top,
        },
      ]}
    >
      <SignupModal
        visible={showSignupModal}
        onClose={() => setShowSignupModal(false)}
        onSuccess={handleSignupSuccess}
        mode="journal"
      />

      {/* Header */}
      <View style={styles.header}>
        <Text
          style={[
            styles.title,
            {
              color: JournalsColors.text,
              fontFamily: fonts?.serif,
            },
          ]}
        >
          My Journals
        </Text>

        <Pressable
          onPress={handleOpenProfile}
          hitSlop={6}
          style={({ pressed }) => [
            styles.profileButton,
            { opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <ProfileIcon width={24} height={24} />
        </Pressable>
      </View>

      {/* Calendar Strip */}
      {isLoggedIn && (
        <CalendarStrip
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          entriesPerDay={entriesPerDay}
          traditionsPerDay={traditionsPerDay}
          expanded={calendarExpanded}
          onToggleExpanded={() => setCalendarExpanded(!calendarExpanded)}
        />
      )}

      {/* Date label */}
      {isLoggedIn && !isLoading && filteredEntries.length > 0 && !calendarExpanded && !showKeyCard && (
        <Text
          style={[
            styles.dateLabel,
            {
              color: JournalsColors.textSecondary,
              fontFamily: fonts?.sans,
            },
          ]}
        >
          {formatSelectedDate()}
        </Text>
      )}

      {/* Content */}
      {isLoading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={JournalsColors.textMuted} />
        </View>
      ) : filteredEntries.length > 0 || showKeyCard ? (
        <FlatList
          ListHeaderComponent={
            showKeyCard ? (
              <>
                <KeyMissingCard
                  state={keyState === 'unverified' ? 'unverified' : 'key-missing'}
                  showHelp={showKeyHelp}
                  checking={isCheckingKey}
                  startingFresh={isStartingFresh}
                  onCheckAgain={handleCheckKeyAgain}
                  onMoreHelp={() => setShowKeyHelp(true)}
                  onStartFresh={handleStartFresh}
                />
                {filteredEntries.length > 0 && !calendarExpanded && (
                  <Text
                    style={[
                      styles.dateLabel,
                      styles.dateLabelInList,
                      {
                        color: JournalsColors.textSecondary,
                        fontFamily: fonts?.sans,
                      },
                    ]}
                  >
                    {formatSelectedDate()}
                  </Text>
                )}
              </>
            ) : null
          }
          ListEmptyComponent={<View style={styles.emptyBelowCard}>{renderEmptyState()}</View>}
          ref={listRef}
          onScroll={(e) => {
            scrollOffset.current = e.nativeEvent.contentOffset.y;
          }}
          scrollEventThrottle={16}
          onLayout={(e) => {
            listHeight.current = e.nativeEvent.layout.height;
          }}
          onContentSizeChange={(_w, h) => {
            contentHeight.current = h;
          }}
          data={filteredEntries}
          renderItem={renderEntry}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Spacing.xl + 80 }, // Extra padding for floating button
          ]}
          showsVerticalScrollIndicator={false}
        />
      ) : (
        renderEmptyState()
      )}

      {/* Floating new chat button */}
      {isLoggedIn && (
        <Pressable
          onPress={handleNewChat}
          style={({ pressed }) => [
            styles.newChatButton,
            {
              bottom: insets.bottom + Spacing.lg,
              opacity: pressed ? 0.9 : 1,
              transform: [{ scale: pressed ? 0.95 : 1 }],
            },
          ]}
        >
          <BlurView
            intensity={60}
            tint="light"
            style={styles.newChatButtonBlur}
          >
            <LinearGradient
              colors={['rgba(255,255,255,0.6)', 'rgba(255,255,255,0.3)']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.newChatButtonInner}
            >
              <AddIcon width={24} height={24} />
            </LinearGradient>
          </BlurView>
        </Pressable>
      )}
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
    paddingVertical: Spacing.sm,
  },
  title: {
    fontSize: 24,
    marginLeft: 10,
  },
  profileButton: {
    width: 32,
    height: 32,
    borderRadius: BorderRadius.full,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  dateLabel: {
    fontSize: Typography.label.fontSize,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.sm,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  // Inside the list, which already has the screen's side padding
  dateLabelInList: {
    paddingHorizontal: Spacing.md,
    paddingTop: 0,
  },
  emptyBelowCard: {
    paddingTop: Spacing.xl,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.xl,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingBottom: 80, // Account for floating button to visually center
  },
  emptyTitle: {
    fontSize: Typography.question.fontSize,
    textAlign: 'center',
    marginBottom: Spacing.sm,
  },
  emptySubtitle: {
    fontSize: Typography.body.fontSize,
    textAlign: 'center',
    lineHeight: Typography.body.lineHeight,
  },
  signupButton: {
    marginTop: Spacing.lg,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.xxl,
    borderRadius: BorderRadius.full,
  },
  signupButtonText: {
    fontSize: Typography.button.fontSize,
    fontWeight: '500',
  },
  // Floating new chat button styles
  newChatButton: {
    position: 'absolute',
    right: Spacing.lg,
    width: 48,
    height: 48,
    borderRadius: 24,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 8,
  },
  newChatButtonBlur: {
    flex: 1,
    borderRadius: 24,
    overflow: 'hidden',
  },
  newChatButtonInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.5)',
  },
});
