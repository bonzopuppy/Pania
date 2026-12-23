import React, { useEffect, useCallback, useState, useRef } from 'react';
import { View, StyleSheet, Keyboard, Alert, Modal, Pressable, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, Fonts, Spacing, BorderRadius, Typography } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useChat, ChatStage } from '@/contexts/ChatContext';
import { aiService, AITimeoutError, Passage } from '@/services/ai';
import { getUserName, getUserId, clearOnboarding } from '@/services/storage';
import { saveJournalEntry, updateJournalEntry, getJournalEntry, CreateJournalEntryParams, ConversationData } from '@/services/journal';
import { buildCompanionTranscript } from '@/services/companion';
import { supabase } from '@/services/supabase';
import {
  EncryptionKeyState,
  getEncryptionKeyState,
  subscribeToEncryptionKeyState,
} from '@/services/encryption';
import { resetEverything } from '@/services/debug';
import { router } from 'expo-router';
import SignupModal from '@/components/SignupModal';

import ChatMessageList from './ChatMessageList';
import type { ArrivingReplySource } from './ArrivingReply';
import ChatInput, { ChatInputRef } from './ChatInput';
import AiErrorNote from './AiErrorNote';
import NotSavedNotice from './NotSavedNotice';

// Figma design colors - cream/peach gradient background (from Prompt screen)
const FigmaColors = {
  gradientTop: '#FFD494',
  gradientBottom: '#FFEFC8',
};

// One AI request, with everything needed to run it again exactly as it was.
type AiCall =
  | { kind: 'clarify'; userInput: string }
  | { kind: 'voices'; userInput: string; clarification: string }
  // The companion's own words, from the conversation so far as text.
  | { kind: 'reply'; transcript: string; shownThinkers: string[] };

// The waiting line for the calls whose answer arrives all at once. The
// companion's reply has none: it shows the Pania mark, then its words as they arrive.
const AI_LOADING_TEXT: Record<Exclude<AiCall['kind'], 'reply'>, string> = {
  clarify: 'Thinking...',
  voices: 'Finding wisdom...',
};

// Longest to wait for the last words of a reply to finish appearing on screen.
const REPLY_SETTLE_TIMEOUT_MS = 4_000;

// How long to wait for the "are the user's words stored?" check before giving up on it.
const SAVE_CHECK_TIMEOUT_MS = 10_000;

const isTypedMessage = (m: { type: string }) => m.type === 'user_input' || m.type === 'user_response';

interface ChatContainerProps {
  onOpenJournals?: () => void;
  restoreEntryId?: string;
}

export default function ChatContainer({ onOpenJournals, restoreEntryId }: ChatContainerProps) {
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme() ?? 'light';
  const colors = Colors[colorScheme];
  const fonts = Fonts;

  const {
    state,
    addGreeting,
    submitUserInput,
    addClarifyingQuestion,
    submitUserResponse,
    addUserMessage,
    setUserInput,
    setClarification,
    addReflectionAcknowledgment,
    declineVoices,
    addOfferedVoice,
    addVoicesIntro,
    showVoiceCards,
    selectVoice,
    seeAnotherVoice,
    setAvailableVoices,
    setLoading,
    setSaved,
    setStage,
    addShownThinkers,
    setJournalEntryId,
    getConversationData,
    restoreFromEntry,
  } = useChat();

  const [userName, setUserName] = useState<string | null>(null);
  const [userNameLoaded, setUserNameLoaded] = useState(false);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const [showSignupModal, setShowSignupModal] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showDevMenu, setShowDevMenu] = useState(false);
  // Set when an AI call has failed (after one quiet retry). Drives the note above the text box.
  const [aiFailure, setAiFailure] = useState<{ call: AiCall; wordsSaved: boolean } | null>(null);
  // The companion's reply while it is being written. It lives here, outside the
  // conversation, so a half-written reply is never saved or sent back to the AI;
  // the finished reply joins the conversation only once it has fully arrived.
  const [arrivingReply, setArrivingReply] = useState<ArrivingReplySource | null>(null);
  const replySettledRef = useRef<(() => void) | null>(null);
  // After "None of these speak to me" the voice cards fold down to one quiet
  // line. This is true while the person has asked to see them again.
  const [voicesShownAgain, setVoicesShownAgain] = useState(false);

  // Latest state for code that runs after an await, where the values captured when
  // the function started may be out of date.
  const stateRef = useRef(state);
  stateRef.current = state;
  const getConversationDataRef = useRef(getConversationData);
  getConversationDataRef.current = getConversationData;
  // The in-flight creation of this conversation's journal entry, so a failure that
  // arrives before it finishes can wait for the entry instead of assuming there is none.
  const initialEntryRef = useRef<Promise<string | null> | null>(null);

  // True once this phone is known not to have the key to the person's journal.
  // The person can still talk; the notice at the top says the conversation
  // will not be saved, and from then on nothing in this conversation is sent
  // to be saved. It stays true for the rest of the conversation even if the
  // key arrives part-way through: saving only the second half, with the notice
  // gone, would leave the person believing the whole conversation was kept.
  const [conversationNotSaved, setConversationNotSaved] = useState(false);
  const notSavedRef = useRef(false);

  useEffect(() => {
    let active = true;
    const note = (keyState: EncryptionKeyState) => {
      if (!active) return;
      if (keyState === 'key-missing' || keyState === 'unverified') {
        notSavedRef.current = true;
        setConversationNotSaved(true);
      }
    };
    getEncryptionKeyState().then(note).catch((error) => {
      console.warn('Could not check the encryption key:', error);
    });
    const stop = subscribeToEncryptionKeyState(note);
    return () => {
      active = false;
      stop();
    };
  }, []);

  // For triple-tap dev menu
  const tapCountRef = useRef(0);
  const lastTapRef = useRef(0);

  // Ref for chat input
  const chatInputRef = useRef<ChatInputRef>(null);

  // Create initial journal entry when user first submits input
  const createInitialEntry = async (text: string): Promise<string | null> => {
    // The notice has told the person this conversation is not being saved.
    if (notSavedRef.current) return null;
    // Check Supabase auth directly (not AsyncStorage) to ensure consistency with saveJournalEntry
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      // Not logged in - can't create entry
      console.log('createInitialEntry: User not authenticated with Supabase, skipping entry creation');
      return null;
    }
    console.log('createInitialEntry: User authenticated, creating entry for:', text.substring(0, 50));

    try {
      // We need to wait briefly for the context to update with the new message
      // So we build a minimal conversation data object here
      const params: CreateJournalEntryParams = {
        userInput: text,
        conversationData: {
          messages: [
            { type: 'greeting', text: state.messages[0]?.type === 'greeting' ? (state.messages[0] as { text: string }).text : 'Hi', timestamp: new Date().toISOString() },
            { type: 'user_input', text, timestamp: new Date().toISOString() },
          ],
          stage: 'loading_clarify',
          userInput: text,
          clarification: '',
          selectedVoice: null,
          shownThinkers: [],
          savedAt: new Date().toISOString(),
          isComplete: false,
        },
      };

      const { entry, error } = await saveJournalEntry(params);
      if (error) {
        console.error('Failed to save initial journal entry:', error);
        return null;
      }
      if (entry) {
        setJournalEntryId(entry.id);
        console.log('Created initial journal entry:', entry.id);
        return entry.id;
      }
      console.warn('No entry returned from saveJournalEntry');
      return null;
    } catch (error) {
      console.error('Failed to create initial entry:', error);
      return null;
    }
  };

  // Update existing journal entry with current conversation state
  const updateEntryConversation = async () => {
    if (!state.journalEntryId || notSavedRef.current) return;

    try {
      const conversationData = getConversationData();
      await updateJournalEntry(state.journalEntryId, {
        userInput: state.userInput,
        clarification: state.clarification || undefined,
        conversationData,
      });
      console.log('Updated journal entry conversation:', state.journalEntryId);
    } catch (error) {
      console.error('Failed to update entry conversation:', error);
    }
  };

  // Load user name on mount (with dev fallback)
  useEffect(() => {
    getUserName().then((name) => {
      // Use fallback name for development if none is set
      setUserName(name || 'Friend');
      setUserNameLoaded(true);
    });
  }, []);

  // Initialize greeting only after userName is loaded (skip if restoring)
  useEffect(() => {
    if (userNameLoaded && state.messages.length === 0 && !restoreEntryId) {
      addGreeting(userName);
    }
  }, [userNameLoaded, userName, state.messages.length, addGreeting, restoreEntryId]);

  // Restore from entry if restoreEntryId is provided
  useEffect(() => {
    if (restoreEntryId && userNameLoaded) {
      const restoreEntry = async () => {
        console.log('Restoring conversation from entry:', restoreEntryId);
        const { entry, error } = await getJournalEntry(restoreEntryId);
        if (error) {
          console.error('Failed to fetch entry for restoration:', error);
          // Fall back to normal greeting
          if (state.messages.length === 0) {
            addGreeting(userName);
          }
          return;
        }
        if (entry?.unreadable) {
          // This device cannot read the saved conversation. Do not reopen it:
          // continuing would save over words that the right key can still open.
          console.warn('Entry cannot be read on this device; not restoring it');
          if (state.messages.length === 0) {
            addGreeting(userName);
          }
          return;
        }
        if (entry) {
          restoreFromEntry(entry);
        }
      };
      restoreEntry();
    }
  }, [restoreEntryId, userNameLoaded]);

  // Track keyboard visibility
  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardWillShow', () => {
      setIsKeyboardVisible(true);
    });
    const hideSub = Keyboard.addListener('keyboardWillHide', () => {
      setIsKeyboardVisible(false);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Auto-save conversation data after meaningful state changes.
  // This runs AFTER render, so getConversationData() has the correct updated state.
  // Fixes: voice selection, reflections, and acknowledgments not being persisted.
  useEffect(() => {
    if (!state.journalEntryId || notSavedRef.current) return;

    // Save in stable states, plus while the reply to a follow-up is being written:
    // the user's follow-up must not depend on the AI reply arriving to be stored.
    const savableStages: ChatStage[] = [
      'awaiting_response',
      'showing_voices',
      'voice_selected',
      'generating_acknowledgment',
      'reflection_acknowledged',
    ];
    if (!savableStages.includes(state.stage)) return;

    const timer = setTimeout(async () => {
      try {
        const conversationData = getConversationData();
        const updates: Partial<CreateJournalEntryParams> = {
          userInput: state.userInput,
          clarification: state.clarification || undefined,
          conversationData,
        };

        // Include voice metadata when a voice is selected
        if (state.selectedVoice) {
          updates.tradition = state.selectedVoice.tradition;
          updates.thinker = state.selectedVoice.thinker;
          updates.passageText = state.selectedVoice.text;
          updates.source = state.selectedVoice.source;
          updates.context = state.selectedVoice.context;
          updates.reflectionQuestion = state.selectedVoice.reflectionQuestion;
        }

        const { error } = await updateJournalEntry(state.journalEntryId!, updates);
        if (error) {
          console.error('Failed to auto-save conversation:', error);
          return;
        }
        console.log('Auto-saved conversation:', state.journalEntryId, 'stage:', state.stage);
      } catch (error) {
        console.error('Failed to auto-save conversation:', error);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [state.messages.length, state.stage, state.selectedVoice, state.journalEntryId]);

  // Store the conversation now and check, from what the database hands back, that
  // everything the user typed is in it. The failure note only claims "Your words are
  // saved." when this returns true.
  const confirmWordsSaved = async (): Promise<boolean> => {
    if (notSavedRef.current) return false;
    const check = async (): Promise<boolean> => {
      // Let any message added just before the failure reach the state first.
      await new Promise((resolve) => setTimeout(resolve, 50));

      let entryId = stateRef.current.journalEntryId;
      if (!entryId && initialEntryRef.current) {
        entryId = await initialEntryRef.current;
      }

      const current = stateRef.current;
      const snapshot = getConversationDataRef.current();
      const typed = snapshot.messages.filter(isTypedMessage).map((m) => (m as { text: string }).text);
      if (typed.length === 0) return false;

      const fields: CreateJournalEntryParams = {
        userInput: current.userInput,
        clarification: current.clarification || undefined,
        conversationData: snapshot,
      };

      const { entry, error } = entryId
        ? await updateJournalEntry(entryId, fields)
        : await saveJournalEntry(fields);
      if (error || !entry) return false;
      if (!entryId) setJournalEntryId(entry.id);

      const stored = entry.conversation_data as ConversationData | null;
      const storedTyped = Array.isArray(stored?.messages)
        ? stored!.messages.filter(isTypedMessage).map((m) => (m as { text: string }).text)
        : [];
      return typed.every((text) => storedTyped.includes(text));
    };

    try {
      return await Promise.race([
        check(),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), SAVE_CHECK_TIMEOUT_MS)),
      ]);
    } catch (error) {
      console.error('Could not confirm the conversation was saved:', error);
      return false;
    }
  };

  // Make the request and return what to do with the answer. Throws on any failure.
  const performAi = async (call: AiCall): Promise<() => void> => {
    switch (call.kind) {
      case 'clarify': {
        const response = await aiService.getClarifyingQuestion(call.userInput);
        return () => addClarifyingQuestion(response.acknowledgment, response.question);
      }
      case 'voices': {
        const response = await aiService.getWisdomPassages(call.userInput, call.clarification);
        return () => {
          setAvailableVoices(response.passages);
          addShownThinkers(response.passages.map(p => p.thinker)); // Track what we showed
          addVoicesIntro('Here are some voices that might speak to your situation:');
          showVoiceCards(response.passages);
        };
      }
      case 'reply': {
        // A fresh holder for each attempt: words from an attempt that failed or
        // ran out of time can no longer reach the screen.
        const arriving: ArrivingReplySource = { words: '', complete: false };
        setArrivingReply(arriving);
        const reply = await aiService.getCompanionReply(call.transcript, call.shownThinkers, (words) => {
          arriving.words = words;
        });
        // The whole reply is here. Let its last words finish appearing before
        // the finished reply takes their place.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, REPLY_SETTLE_TIMEOUT_MS);
          replySettledRef.current = () => {
            clearTimeout(timer);
            resolve();
          };
          arriving.words = reply.text;
          arriving.complete = true;
        });
        replySettledRef.current = null;
        return () => {
          if (reply.text) addReflectionAcknowledgment(reply.text);
          // Rarely, the companion brings one voice; it shows after its words.
          if (reply.voice) addOfferedVoice(reply.voice);
        };
      }
    }
  };

  // Run an AI call. One quiet second attempt covers brief blips; if that fails too,
  // the note above the text box appears with Retry. Nothing stands in for the reply.
  const runAi = async (call: AiCall) => {
    setAiFailure(null);
    setLoading(false);
    setArrivingReply(null);
    if (call.kind !== 'reply') setLoading(true, AI_LOADING_TEXT[call.kind]);
    try {
      let apply: () => void;
      try {
        apply = await performAi(call);
      } catch (firstError) {
        // The user has already waited the full time limit; don't double it silently.
        if (firstError instanceof AITimeoutError) throw firstError;
        await new Promise((resolve) => setTimeout(resolve, 1000));
        apply = await performAi(call);
      }
      setLoading(false);
      setArrivingReply(null);
      apply();
    } catch (error) {
      console.warn('AI call failed:', call.kind, error instanceof Error ? error.message : error);
      // Take any half-written reply off the screen straight away; the mark
      // stays while the save check runs, as the spinner does for the other calls.
      if (call.kind === 'reply') setArrivingReply({ words: '', complete: false });
      const wordsSaved = await confirmWordsSaved();
      setLoading(false);
      setArrivingReply(null);
      setAiFailure({ call, wordsSaved });
    }
  };

  // Handle stage transitions - API calls
  useEffect(() => {
    if (state.stage === 'loading_clarify') {
      runAi({ kind: 'clarify', userInput: state.userInput });
    } else if (state.stage === 'loading_voices') {
      runAi({ kind: 'voices', userInput: state.userInput, clarification: state.clarification });
    } else if (state.stage === 'generating_acknowledgment') {
      // The companion replies in its own words, with the whole conversation in
      // front of it: the entry, the earlier answers, the voices shown, and
      // whether one was chosen or none of them landed.
      runAi({
        kind: 'reply',
        transcript: buildCompanionTranscript(state.messages, state.availableVoices),
        shownThinkers: state.shownThinkers,
      });
    }
  }, [state.stage]);

  // The user typed something new while the note was showing: keep it, fold it into
  // what the failed request was built from, and try again.
  const handleSubmitAfterFailure = (text: string, call: AiCall) => {
    addUserMessage(text);
    const join = (before: string, addition: string) => (before ? `${before}\n\n${addition}` : addition);
    switch (call.kind) {
      case 'clarify': {
        const userInput = join(call.userInput, text);
        setUserInput(userInput);
        runAi({ ...call, userInput });
        break;
      }
      case 'voices': {
        const clarification = join(call.clarification, text);
        setClarification(clarification);
        runAi({ ...call, clarification });
        break;
      }
      case 'reply':
        runAi({ ...call, transcript: `${call.transcript}\n\nPerson: ${text}` });
        break;
    }
  };

  const handlePromptSelect = (prompt: string) => {
    // Populate the input field instead of submitting directly
    chatInputRef.current?.setText(prompt);
  };

  const handleSubmit = async (text: string) => {
    if (aiFailure) {
      handleSubmitAfterFailure(text, aiFailure.call);
      return;
    }
    if (state.stage === 'awaiting_input') {
      submitUserInput(text);
      // Create initial journal entry for logged-in users
      initialEntryRef.current = createInitialEntry(text);
    } else if (state.stage === 'awaiting_response' && state.shownThinkers.length === 0) {
      submitUserResponse(text);
    } else if (
      // An older saved conversation can be waiting for an answer after voices
      // were already shown; it joins the open conversation too.
      state.stage === 'awaiting_response' ||
      state.stage === 'showing_voices' ||
      state.stage === 'voice_selected' ||
      state.stage === 'reflection_acknowledged'
    ) {
      // Once the first voices have been shown, whatever the person writes (about
      // the cards, a reflection on the one they chose, or anything else) gets a
      // reply in the companion's own words. The stage change triggers it once
      // the new message is in the conversation.
      addUserMessage(text);
      setStage('generating_acknowledgment');
    }
  };

  const handleSelectVoice = (voice: Passage) => {
    // The cards can be brought back while the companion is still writing its
    // reply. Choosing one then would put the voice above a reply that was
    // written about none of them landing, so wait until the reply is in.
    if (state.stage === 'generating_acknowledgment') return;
    selectVoice(voice);
    // Auto-save when selecting a voice (if logged in)
    handleAutoSave(voice);
  };

  const handleAutoSave = async (voice: Passage) => {
    if (notSavedRef.current) return;
    const userId = await getUserId();
    if (!userId) {
      // Not logged in - will prompt on explicit save
      return;
    }

    // Auto-save for logged-in users
    setIsSaving(true);
    try {
      if (state.journalEntryId) {
        // Update existing entry with the chosen voice only. The conversation itself is
        // written by the auto-save effect once the selection has rendered; sending the
        // snapshot we hold here (taken before the selection) could arrive late and
        // overwrite newer messages.
        const { error } = await updateJournalEntry(state.journalEntryId, {
          tradition: voice.tradition,
          thinker: voice.thinker,
          passageText: voice.text,
          source: voice.source,
          context: voice.context,
          reflectionQuestion: voice.reflectionQuestion,
        });
        if (!error) {
          setSaved(true);
        }
      } else {
        // Create new entry (fallback, shouldn't normally happen)
        // Build conversation data with the selected voice
        const conversationData = getConversationData();
        // Ensure the voice is marked as selected in the data
        conversationData.selectedVoice = voice;
        conversationData.isComplete = true;
        const params: CreateJournalEntryParams = {
          userInput: state.userInput,
          clarification: state.clarification,
          tradition: voice.tradition,
          thinker: voice.thinker,
          passageText: voice.text,
          source: voice.source,
          context: voice.context,
          reflectionQuestion: voice.reflectionQuestion,
          conversationData,
        };

        const { entry, error } = await saveJournalEntry(params);
        if (!error) {
          setSaved(true);
          if (entry) {
            setJournalEntryId(entry.id);
          }
        }
      }
    } catch (error) {
      console.error('Auto-save failed:', error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = async () => {
    const userId = await getUserId();

    if (!userId) {
      // Not logged in - show signup modal
      setShowSignupModal(true);
      return;
    }

    if (state.isSaved || notSavedRef.current) {
      // Already saved, or the notice has said this conversation is not saved
      return;
    }

    // Save entry
    setIsSaving(true);
    try {
      if (!state.selectedVoice) return;

      const conversationData = getConversationData();
      conversationData.isComplete = true;

      if (state.journalEntryId) {
        // Update existing entry
        const { error } = await updateJournalEntry(state.journalEntryId, {
          tradition: state.selectedVoice.tradition,
          thinker: state.selectedVoice.thinker,
          passageText: state.selectedVoice.text,
          source: state.selectedVoice.source,
          context: state.selectedVoice.context,
          reflectionQuestion: state.selectedVoice.reflectionQuestion,
          conversationData,
        });
        if (error) {
          Alert.alert('Error', `Failed to save: ${error.message}`);
        } else {
          setSaved(true);
          Alert.alert('Saved!', 'Your reflection has been saved to your journal.');
        }
      } else {
        // Create new entry
        const params: CreateJournalEntryParams = {
          userInput: state.userInput,
          clarification: state.clarification,
          tradition: state.selectedVoice.tradition,
          thinker: state.selectedVoice.thinker,
          passageText: state.selectedVoice.text,
          source: state.selectedVoice.source,
          context: state.selectedVoice.context,
          reflectionQuestion: state.selectedVoice.reflectionQuestion,
          conversationData,
        };

        const { entry, error } = await saveJournalEntry(params);
        if (error) {
          Alert.alert('Error', `Failed to save: ${error.message}`);
        } else {
          setSaved(true);
          if (entry) {
            setJournalEntryId(entry.id);
          }
          Alert.alert('Saved!', 'Your reflection has been saved to your journal.');
        }
      }
    } catch (error) {
      Alert.alert('Error', 'Something went wrong. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSignupSuccess = async () => {
    setShowSignupModal(false);
    // After signup, save the entry
    await handleSave();
  };

  // Go back to showing the SAME set of voice cards (before reflection)
  const handleSeeAnotherFromSameSet = () => {
    if (state.availableVoices.length === 0) return;
    seeAnotherVoice();
    showVoiceCards(state.availableVoices);
  };

  const handleNoneSelected = () => {
    // Either way the cards fold down to the quiet line.
    setVoicesShownAgain(false);
    // The person brought the cards back for another look and is setting them
    // aside again: the companion has already answered that, so nothing is sent.
    if (state.stage !== 'showing_voices') return;
    // No fixed question and no new set of cards: the companion answers in its own
    // words, knowing which voices were shown and what the person wrote before them.
    declineVoices();
  };

  // The cards are folded once they have been set aside, until "Show again".
  // Only a "None of these" that came after the cards on screen counts: cards
  // brought back by "See another voice" start out open.
  const voiceCardsIndex = state.messages.findIndex((m) => m.type === 'voice_cards');
  const voicesSetAside =
    voiceCardsIndex !== -1 &&
    state.messages.some((m, index) => index > voiceCardsIndex && m.type === 'voices_declined');
  const voicesFolded = voicesSetAside && !voicesShownAgain;

  // Triple-tap for dev menu, also dismisses keyboard on tap
  const handleGreetingPress = () => {
    // Dismiss keyboard on any tap in the chat area
    Keyboard.dismiss();

    const now = Date.now();
    if (now - lastTapRef.current < 500) {
      tapCountRef.current += 1;
      if (tapCountRef.current >= 3) {
        setShowDevMenu(true);
        tapCountRef.current = 0;
      }
    } else {
      tapCountRef.current = 1;
    }
    lastTapRef.current = now;
  };

  const handleResetOnboarding = async () => {
    Alert.alert(
      'Reset Onboarding',
      'This will clear your name and show the welcome screen on next launch.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: async () => {
            await clearOnboarding();
            setShowDevMenu(false);
            router.replace('/welcome');
          },
        },
      ]
    );
  };

  const handleResetEverything = async () => {
    Alert.alert(
      'Reset Everything',
      'This will clear ALL data including auth, local storage, and flow tracking.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset All',
          style: 'destructive',
          onPress: async () => {
            await resetEverything();
            setShowDevMenu(false);
            router.replace('/welcome');
          },
        },
      ]
    );
  };

  // Determine if input should be shown
  // After an AI failure the text box is always reachable, whatever stage the failure left us in.
  const showInput = !!aiFailure || state.stage === 'awaiting_input' || state.stage === 'awaiting_response' || state.stage === 'showing_voices' || state.stage === 'voice_selected' || state.stage === 'reflection_acknowledged';
  const showPromptChips = state.stage === 'awaiting_input' && !isKeyboardVisible;

  // Get placeholder text based on stage
  const getPlaceholder = (): string => {
    if (aiFailure?.call.kind === 'clarify') {
      return 'Share what\'s on your mind...';
    }
    if (aiFailure?.call.kind === 'voices') {
      return 'Share your thoughts...';
    }
    if (aiFailure?.call.kind === 'reply') {
      return 'Share your thoughts...';
    }
    if (state.stage === 'awaiting_input') {
      return 'Share what\'s on your mind...';
    }
    if (state.stage === 'awaiting_response') {
      return 'Share your thoughts...';
    }
    if (state.stage === 'showing_voices') {
      return 'Ask about any card or share more...';
    }
    if (state.stage === 'voice_selected') {
      return 'Add your reflections...';
    }
    if (state.stage === 'reflection_acknowledged') {
      return 'Share your thoughts...';
    }
    return 'Type a message...';
  };

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: insets.top,
          backgroundColor: FigmaColors.gradientTop,
        },
      ]}
    >
      {/* Gradient background */}
      <LinearGradient
        colors={[FigmaColors.gradientTop, FigmaColors.gradientBottom]}
        style={StyleSheet.absoluteFill}
      />

      {/* Signup Modal */}
      <SignupModal
        visible={showSignupModal}
        onClose={() => setShowSignupModal(false)}
        onSuccess={handleSignupSuccess}
        mode="save"
      />

      {/* Dev Menu Modal */}
      <Modal
        visible={showDevMenu}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDevMenu(false)}
      >
        <Pressable
          style={styles.modalOverlay}
          onPress={() => setShowDevMenu(false)}
        >
          <View
            style={[
              styles.devMenuContainer,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.devMenuTitle,
                {
                  color: colors.text,
                  fontFamily: fonts?.sans,
                },
              ]}
            >
              Dev Menu
            </Text>

            <Pressable
              onPress={handleResetOnboarding}
              style={({ pressed }) => [
                styles.devMenuItem,
                {
                  backgroundColor: pressed ? colors.backgroundInput : 'transparent',
                },
              ]}
            >
              <Text
                style={[
                  styles.devMenuItemText,
                  {
                    color: colors.textSecondary,
                    fontFamily: fonts?.sans,
                  },
                ]}
              >
                Reset Onboarding
              </Text>
            </Pressable>

            <View style={[styles.devMenuDivider, { backgroundColor: colors.divider }]} />

            <Pressable
              onPress={handleResetEverything}
              style={({ pressed }) => [
                styles.devMenuItem,
                {
                  backgroundColor: pressed ? colors.backgroundInput : 'transparent',
                },
              ]}
            >
              <Text
                style={[
                  styles.devMenuItemText,
                  {
                    color: '#ff4444',
                    fontFamily: fonts?.sans,
                  },
                ]}
              >
                Reset Everything
              </Text>
            </Pressable>

            <View style={[styles.devMenuDivider, { backgroundColor: colors.divider }]} />

            <Pressable
              onPress={() => setShowDevMenu(false)}
              style={({ pressed }) => [
                styles.devMenuItem,
                {
                  backgroundColor: pressed ? colors.backgroundInput : 'transparent',
                },
              ]}
            >
              <Text
                style={[
                  styles.devMenuItemText,
                  {
                    color: colors.textMuted,
                    fontFamily: fonts?.sans,
                  },
                ]}
              >
                Close
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Chat Messages */}
      <View style={styles.chatArea}>
        <ChatMessageList
          messages={state.messages}
          userName={userName}
          stage={state.stage}
          onSelectVoice={handleSelectVoice}
          onSeeAnother={handleSeeAnotherFromSameSet}
          onSave={handleSave}
          onSelectPrompt={handlePromptSelect}
          onNoneSelected={handleNoneSelected}
          voicesFolded={voicesFolded}
          onShowVoicesAgain={() => setVoicesShownAgain(true)}
          onBackgroundPress={handleGreetingPress}
          showPromptChips={showPromptChips}
          isSaving={isSaving}
          isSaved={state.isSaved}
          bottomInset={(showInput ? 80 : insets.bottom) + (aiFailure ? 52 : 0)}
          hideSkeleton={!!aiFailure}
          arrivingReply={arrivingReply}
          onArrivingReplySettled={() => replySettledRef.current?.()}
          notice={
            conversationNotSaved ? (
              <NotSavedNotice onWhatCanIDo={() => router.push('/journals?keyHelp=1')} />
            ) : null
          }
        />
      </View>

      {/* AI failure note (Figma: sits just above the text box) */}
      {aiFailure && (
        <AiErrorNote
          wordsSaved={aiFailure.wordsSaved}
          onRetry={() => runAi(aiFailure.call)}
        />
      )}

      {/* Input */}
      {showInput && (
        <View style={{ paddingBottom: isKeyboardVisible ? 0 : insets.bottom }}>
          <ChatInput
            ref={chatInputRef}
            onSubmit={handleSubmit}
            placeholder={getPlaceholder()}
            disabled={!showInput}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  chatArea: {
    flex: 1,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.xl,
  },
  devMenuContainer: {
    width: '100%',
    maxWidth: 300,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    padding: Spacing.md,
  },
  devMenuTitle: {
    fontSize: Typography.body.fontSize,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: Spacing.md,
  },
  devMenuItem: {
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.sm,
    borderRadius: BorderRadius.sm,
  },
  devMenuItemText: {
    fontSize: Typography.body.fontSize,
    textAlign: 'center',
  },
  devMenuDivider: {
    height: 1,
    marginVertical: Spacing.xs,
  },
});
