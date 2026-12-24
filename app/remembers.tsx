import React, { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';

// The close mark and the remove mark are the same drawing in the design.
import CrossIcon from '@/assets/images/icons/remove_line.svg';
import SwitchOff from '@/assets/images/icons/switch_off.svg';
import SwitchOn from '@/assets/images/icons/switch_on.svg';
import { Fonts } from '@/constants/theme';
import { getChosenVoices } from '@/services/journal';
import {
  MemoryState,
  eraseAllMemory,
  loadMemory,
  removeRememberedLine,
  removeRememberedVoiceLine,
  setRememberingPaused,
  voiceLinesFor,
} from '@/services/memory';
import { describeLookedOver, hasAnythingStored } from '@/services/memoryRules';

// Figma: Pania file, "App: decisions", "What Pania remembers: options (draft
// by Claude)", frames 2 "The page, remembering on" and 3 "The page, paused".
// Headings are Gambarino (the draft shows Figtree only because Gambarino was
// not available in Figma).
// The line under the remembered lines: same page, "Last looked over - C
// footnote that says what changed (Chosen)".
const TEXT = '#282621';
const TEXT_SOFT = 'rgba(40, 38, 33, 0.72)';
const CARD_GRADIENT = ['rgba(255, 255, 255, 0.70)', 'rgba(255, 255, 255, 0.51)'] as const;

type ChosenVoices = Awaited<ReturnType<typeof getChosenVoices>>;

export default function RemembersScreen() {
  const insets = useSafeAreaInsets();
  // null while the first look-up is on its way.
  const [memory, setMemory] = useState<MemoryState | null>(null);
  const [chosenVoices, setChosenVoices] = useState<ChosenVoices>([]);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      Promise.all([loadMemory(), getChosenVoices()]).then(([state, voices]) => {
        if (!active) return;
        setMemory(state);
        setChosenVoices(voices);
      });
      return () => {
        active = false;
      };
    }, [])
  );

  // Every change is shown straight away and then confirmed by what was saved.
  // If it could not be saved, the page goes back to how it was, without a message.
  const apply = async (
    optimistic: MemoryState | null,
    save: () => Promise<{ state: MemoryState; saved: boolean }>
  ) => {
    if (busy) return;
    setBusy(true);
    const before = memory;
    if (optimistic) setMemory(optimistic);
    const { state, saved } = await save();
    setMemory(saved || state.status === 'ready' ? state : before);
    setBusy(false);
  };

  const ready = memory?.status === 'ready' ? memory : null;
  // With memory out of reach (offline, or not set up on the server yet) the
  // page shows what it would with nothing remembered.
  const paused = ready?.paused ?? false;
  const noteLines = ready?.content.lines ?? [];
  const voiceLines = ready ? voiceLinesFor(chosenVoices, ready.content) : [];
  // When the note was last looked over, on this device's own clock. Nothing
  // is shown until it has been looked over at least once.
  const lookedOver = ready ? describeLookedOver(ready.content.lookedOver, new Date()) : null;
  const canErase = !!ready && hasAnythingStored(ready.content, voiceLines);
  const lines = [
    ...noteLines.map((line) => ({
      id: line.id,
      text: line.text,
      remove: () =>
        apply(
          ready && { ...ready, content: { ...ready.content, lines: noteLines.filter((l) => l.id !== line.id) } },
          () => removeRememberedLine(line.id)
        ),
    })),
    ...voiceLines.map((line) => ({
      id: line.id,
      text: line.text,
      remove: () => apply(null, () => removeRememberedVoiceLine(line.traditions)),
    })),
  ];

  const togglePaused = () => {
    if (!ready) return;
    apply({ ...ready, paused: !paused }, () => setRememberingPaused(!paused));
  };

  const confirmErase = () => {
    // No Figma frame for this step: wording of our own.
    Alert.alert('Erase everything?', "Pania will forget everything on this page. This can't be undone.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Erase everything', style: 'destructive', onPress: () => apply(null, eraseAllMemory) },
    ]);
  };

  let content: React.ReactNode = null;
  if (memory?.status === 'locked') {
    // A phone without the key to the journal: memory is not read, used or
    // written here. Same words as an entry that cannot be opened (PAN-64).
    content = (
      <Card>
        <Text style={[styles.line, { fontFamily: Fonts.sansMedium }]}>{"Can't be shown on this device"}</Text>
      </Card>
    );
  } else if (memory) {
    content = (
      <>
        <Card>
          <View style={styles.switchHeader}>
            <Text style={[styles.switchTitle, { fontFamily: Fonts.serif }]} accessibilityRole="header">
              {paused ? 'Remembering is paused' : 'Remembering is on'}
            </Text>
            <Pressable
              onPress={togglePaused}
              disabled={!ready || busy}
              hitSlop={10}
              accessibilityRole="switch"
              accessibilityLabel="Remembering"
              accessibilityState={{ checked: !paused, disabled: !ready }}
            >
              {paused ? <SwitchOff width={44} height={26} /> : <SwitchOn width={44} height={26} />}
            </Pressable>
          </View>
          <Text style={[styles.explanation, { fontFamily: Fonts.sansMedium }]}>
            {paused
              ? "Pania isn't adding anything new, and isn't drawing on this when you talk. What's below stays here until you erase it."
              : "Pania keeps a short note so it can pick up where you left off. Only you can read it. It may have things wrong; remove anything that doesn't fit."}
          </Text>
        </Card>

        <Card>
          {lines.length === 0 ? (
            // No Figma frame for an empty page: wording of our own.
            <Text style={[styles.explanation, { fontFamily: Fonts.sansMedium }]}>Nothing remembered yet.</Text>
          ) : (
            lines.map((line, index) => (
              <React.Fragment key={line.id}>
                {index > 0 && <View style={styles.divider} />}
                <View style={styles.lineRow}>
                  <Text style={[styles.line, styles.lineText, { fontFamily: Fonts.sansMedium }]}>{line.text}</Text>
                  <Pressable
                    onPress={line.remove}
                    disabled={busy}
                    hitSlop={12}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove: ${line.text}`}
                    style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
                  >
                    <CrossIcon width={16} height={16} />
                  </Pressable>
                </View>
              </React.Fragment>
            ))
          )}
        </Card>

        {lookedOver && <Text style={[styles.lookedOver, { fontFamily: Fonts.sansMedium }]}>{lookedOver}</Text>}

        {canErase && (
          <Pressable
            onPress={confirmErase}
            disabled={busy}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.eraseButton,
              lookedOver ? styles.eraseButtonAfterFootnote : null,
              pressed && styles.eraseButtonPressed,
            ]}
          >
            <Text style={[styles.eraseText, { fontFamily: Fonts.sansSemiBold }]}>Erase everything</Text>
          </Pressable>
        )}
      </>
    );
  }

  return (
    <LinearGradient
      colors={['#66BAB7', '#A5DEE4']}
      style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { fontFamily: Fonts.serif }]} accessibilityRole="header">
          What Pania remembers
        </Text>
        <Pressable
          onPress={() => router.back()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={({ pressed }) => [styles.closeButton, { opacity: pressed ? 0.7 : 1 }]}
        >
          <LinearGradient colors={CARD_GRADIENT} style={styles.closeButtonFill}>
            <CrossIcon width={16} height={16} />
          </LinearGradient>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {content}
      </ScrollView>
    </LinearGradient>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <LinearGradient colors={CARD_GRADIENT} style={styles.card}>
      {children}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  // Figma: title at 24 from the left, 17 below the status bar; close button
  // 32 across, 24 from the right; 22 between the button and the first card.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 15,
    paddingBottom: 22,
  },
  title: {
    fontSize: 22,
    lineHeight: 26.4,
    color: TEXT,
  },
  closeButton: {
    width: 32,
    height: 32,
    borderRadius: 24,
    overflow: 'hidden',
  },
  closeButtonFill: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 16,
  },
  card: {
    borderRadius: 24,
    overflow: 'hidden',
    padding: 24,
    gap: 16,
  },
  switchHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  switchTitle: {
    flex: 1,
    fontSize: 16,
    lineHeight: 20,
    color: TEXT,
  },
  explanation: {
    fontSize: 14,
    lineHeight: 18.9,
    color: TEXT_SOFT,
  },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  line: {
    fontSize: 14,
    lineHeight: 18.9,
    color: TEXT,
  },
  lineText: {
    flex: 1,
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(40, 38, 33, 0.12)',
  },
  // Figma: 13pt Figtree Medium in the soft text colour, centred, 313 wide
  // (24 in from each side of the cards), 16 below the lines.
  lookedOver: {
    fontSize: 13,
    lineHeight: 17.55,
    color: TEXT_SOFT,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  // Figma: 24 between the lines and the button (the list's own gap is 16).
  eraseButton: {
    height: 48,
    marginTop: 8,
    borderRadius: 64,
    borderWidth: 1,
    borderColor: 'rgba(40, 38, 33, 0.16)',
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Figma: 19 between the footnote and the button (the list's own gap is 16).
  eraseButtonAfterFootnote: {
    marginTop: 3,
  },
  eraseButtonPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.5)',
  },
  eraseText: {
    fontSize: 16,
    lineHeight: 21.6,
    color: TEXT,
  },
});
