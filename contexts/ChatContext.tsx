import React, { createContext, useContext, useReducer, useCallback } from 'react';
import { Passage } from '@/services/ai';
import { JournalEntry, ConversationData, ConversationMessage } from '@/services/journal';

// Chat message types
export type ChatMessage =
  // `question` and `starters` are set only when the greeting was written from
  // what Pania remembers (PAN-73). Without them the fixed words are shown.
  | { type: 'greeting'; text: string; question?: string; starters?: string[]; id: string }
  | { type: 'user_input'; text: string; id: string }
  | { type: 'clarifying_question'; text: string; acknowledgment?: string; id: string }
  | { type: 'user_response'; text: string; id: string }
  | { type: 'voices_intro'; text: string; id: string }
  | { type: 'voice_cards'; voices: Passage[]; id: string }
  | { type: 'selected_voice'; voice: Passage; expanded: boolean; id: string }
  | { type: 'loading'; text?: string; id: string }
  // The companion's own words. Used for every reply after the first voice cards
  // (the name is from when this was only an acknowledgment of a reflection).
  | { type: 'reflection_acknowledgment'; text: string; id: string }
  // The person tapped "None of these speak to me". Not shown; kept so the
  // companion, and the saved conversation, know it happened.
  | { type: 'voices_declined'; id: string }
  // A single voice the companion brought mid-conversation.
  | { type: 'offered_voice'; voice: Passage; id: string };

export type ChatStage =
  | 'initial'
  | 'awaiting_input'
  | 'loading_clarify'
  | 'awaiting_response'
  | 'loading_voices'
  | 'showing_voices'
  | 'voice_selected'
  | 'generating_acknowledgment' // the companion is writing a reply
  | 'reflection_acknowledged'; // open conversation: the person can write whenever they like

export interface ChatState {
  messages: ChatMessage[];
  stage: ChatStage;
  selectedVoice: Passage | null;
  availableVoices: Passage[];  // The current set of voice cards (for "see another voice")
  userInput: string;
  clarification: string;
  isSaved: boolean;
  error: string | null;
  shownThinkers: string[];  // Track thinker names shown in this session
  journalEntryId: string | null;  // Track the current journal entry being built
}

// Actions
type ChatAction =
  | { type: 'ADD_MESSAGE'; message: ChatMessage }
  | { type: 'UPDATE_MESSAGE'; id: string; updates: Partial<ChatMessage> }
  | { type: 'REMOVE_MESSAGE'; id: string }
  | { type: 'SET_STAGE'; stage: ChatStage }
  | { type: 'SET_USER_INPUT'; input: string }
  | { type: 'SET_CLARIFICATION'; clarification: string }
  | { type: 'SELECT_VOICE'; voice: Passage }
  | { type: 'EXPAND_VOICE'; expanded: boolean }
  | { type: 'SET_SAVED'; saved: boolean }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'RESET_CHAT' }
  | { type: 'RESET_TO_VOICES' }
  | { type: 'SET_AVAILABLE_VOICES'; voices: Passage[] }
  | { type: 'ADD_SHOWN_THINKERS'; thinkers: string[] }
  | { type: 'SET_JOURNAL_ENTRY_ID'; id: string | null }
  | { type: 'RESTORE_FROM_ENTRY'; entry: JournalEntry };

// Initial state
const initialState: ChatState = {
  messages: [],
  stage: 'initial',
  selectedVoice: null,
  availableVoices: [],
  userInput: '',
  clarification: '',
  isSaved: false,
  error: null,
  shownThinkers: [],
  journalEntryId: null,
};

// Reducer
function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'ADD_MESSAGE':
      return {
        ...state,
        messages: [...state.messages, action.message],
      };

    case 'UPDATE_MESSAGE':
      return {
        ...state,
        messages: state.messages.map((msg) =>
          msg.id === action.id ? ({ ...msg, ...action.updates } as ChatMessage) : msg
        ),
      };

    case 'REMOVE_MESSAGE':
      return {
        ...state,
        messages: state.messages.filter((msg) => msg.id !== action.id),
      };

    case 'SET_STAGE':
      return {
        ...state,
        stage: action.stage,
      };

    case 'SET_USER_INPUT':
      return {
        ...state,
        userInput: action.input,
      };

    case 'SET_CLARIFICATION':
      return {
        ...state,
        clarification: action.clarification,
      };

    case 'SELECT_VOICE':
      return {
        ...state,
        selectedVoice: action.voice,
        stage: 'voice_selected',
      };

    case 'EXPAND_VOICE':
      return {
        ...state,
        messages: state.messages.map((msg) =>
          msg.type === 'selected_voice' ? { ...msg, expanded: action.expanded } : msg
        ),
      };

    case 'SET_SAVED':
      return {
        ...state,
        isSaved: action.saved,
      };

    case 'SET_ERROR':
      return {
        ...state,
        error: action.error,
      };

    case 'RESET_CHAT':
      return {
        ...initialState,
        messages: [
          {
            type: 'greeting',
            text: getGreeting(),
            id: generateId(),
          },
        ],
        stage: 'awaiting_input',
      };

    case 'RESET_TO_VOICES':
      // Remove selected_voice message and go back to showing voice cards
      return {
        ...state,
        messages: state.messages.filter((msg) => msg.type !== 'selected_voice'),
        selectedVoice: null,
        stage: 'showing_voices',
        isSaved: false,
      };

    case 'SET_AVAILABLE_VOICES':
      return {
        ...state,
        availableVoices: action.voices,
      };

    case 'ADD_SHOWN_THINKERS':
      return {
        ...state,
        shownThinkers: [...state.shownThinkers, ...action.thinkers],
      };

    case 'SET_JOURNAL_ENTRY_ID':
      return {
        ...state,
        journalEntryId: action.id,
      };

    case 'RESTORE_FROM_ENTRY': {
      const entry = action.entry;
      const conversationData = entry.conversation_data as ConversationData | null;

      if (!conversationData) {
        // Can't restore without conversation data
        return state;
      }

      // Convert stored conversation messages back to ChatMessages
      const restoredMessages = conversationData.messages.map((msg, index): ChatMessage | null => {
        const id = `restored-${index}-${Date.now()}`;
        switch (msg.type) {
          case 'greeting':
            return msg.question ? { type: 'greeting', text: msg.text, question: msg.question, id } : { type: 'greeting', text: msg.text, id };
          case 'user_input':
            return { type: 'user_input', text: msg.text, id };
          case 'clarifying_question':
            return { type: 'clarifying_question', text: msg.text, acknowledgment: msg.acknowledgment, id };
          case 'user_response':
            return { type: 'user_response', text: msg.text, id };
          case 'voices_intro':
            return { type: 'voices_intro', text: msg.text, id };
          case 'voice_cards':
            return { type: 'voice_cards', voices: msg.voices, id };
          case 'selected_voice':
            return { type: 'selected_voice', voice: msg.voice, expanded: true, id };
          case 'reflection_acknowledgment':
            return { type: 'reflection_acknowledgment', text: msg.text, id };
          case 'voices_declined':
            return { type: 'voices_declined', id };
          case 'offered_voice':
            return { type: 'offered_voice', voice: msg.voice, id };
          default:
            // A message type this version doesn't know: leave it out
            return null;
        }
      }).filter((msg): msg is ChatMessage => msg !== null);

      return {
        ...state,
        messages: restoredMessages,
        stage: conversationData.stage as ChatStage,
        userInput: conversationData.userInput,
        clarification: conversationData.clarification,
        selectedVoice: conversationData.selectedVoice,
        availableVoices: conversationData.availableVoices || [],
        shownThinkers: conversationData.shownThinkers || [],
        journalEntryId: entry.id,
        isSaved: false,
        error: null,
      };
    }

    default:
      return state;
  }
}

// Helper functions
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

function getGreeting(): string {
  return 'Hi';
}

// Context
interface ChatContextValue {
  state: ChatState;
  // Actions
  addGreeting: (userName?: string | null, opening?: { question: string; starters: string[] } | null) => void;
  submitUserInput: (text: string) => void;
  addClarifyingQuestion: (acknowledgment: string, question: string) => void;
  submitUserResponse: (text: string) => void;
  addUserMessage: (text: string) => void;
  setUserInput: (text: string) => void;
  setClarification: (text: string) => void;
  addReflectionAcknowledgment: (text: string) => void;
  declineVoices: () => void;
  addOfferedVoice: (voice: Passage) => void;
  addVoicesIntro: (text: string) => void;
  showVoiceCards: (voices: Passage[]) => void;
  selectVoice: (voice: Passage) => void;
  expandVoice: (expanded: boolean) => void;
  seeAnotherVoice: () => void;
  setAvailableVoices: (voices: Passage[]) => void;
  startOver: () => void;
  setLoading: (isLoading: boolean, text?: string) => void;
  setSaved: (saved: boolean) => void;
  setError: (error: string | null) => void;
  addShownThinkers: (thinkers: string[]) => void;
  // Stage helpers
  setStage: (stage: ChatStage) => void;
  // Journal entry tracking
  setJournalEntryId: (id: string | null) => void;
  restoreFromEntry: (entry: JournalEntry) => void;
  // Helper to get current conversation data for saving
  getConversationData: () => ConversationData;
}

const ChatContext = createContext<ChatContextValue | null>(null);

// Provider
export function ChatProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(chatReducer, initialState);

  const addGreeting = useCallback((userName?: string | null, opening?: { question: string; starters: string[] } | null) => {
    const greeting = getGreeting();
    const text = userName ? `${greeting}, ${userName}` : greeting;
    dispatch({
      type: 'ADD_MESSAGE',
      message: opening
        ? { type: 'greeting', text, question: opening.question, starters: opening.starters, id: generateId() }
        : { type: 'greeting', text, id: generateId() },
    });
    dispatch({ type: 'SET_STAGE', stage: 'awaiting_input' });
  }, []);

  const submitUserInput = useCallback((text: string) => {
    dispatch({
      type: 'ADD_MESSAGE',
      message: { type: 'user_input', text, id: generateId() },
    });
    dispatch({ type: 'SET_USER_INPUT', input: text });
    dispatch({ type: 'SET_STAGE', stage: 'loading_clarify' });
  }, []);

  const addClarifyingQuestion = useCallback((acknowledgment: string, question: string) => {
    // Remove loading message if present
    dispatch({ type: 'SET_STAGE', stage: 'awaiting_response' });
    dispatch({
      type: 'ADD_MESSAGE',
      message: {
        type: 'clarifying_question',
        text: question,
        acknowledgment,
        id: generateId(),
      },
    });
  }, []);

  const submitUserResponse = useCallback((text: string) => {
    dispatch({
      type: 'ADD_MESSAGE',
      message: { type: 'user_response', text, id: generateId() },
    });
    dispatch({ type: 'SET_CLARIFICATION', clarification: text });
    dispatch({ type: 'SET_STAGE', stage: 'loading_voices' });
  }, []);

  // Show (and, via auto-save, store) something the user typed without changing the stage.
  // Used when we need to ask the AI what the user meant before deciding what happens next.
  const addUserMessage = useCallback((text: string) => {
    dispatch({
      type: 'ADD_MESSAGE',
      message: { type: 'user_response', text, id: generateId() },
    });
  }, []);

  // Used when the user adds to what they wrote after an AI call failed: the text the
  // next AI call is built from has to include the addition.
  const setUserInput = useCallback((text: string) => {
    dispatch({ type: 'SET_USER_INPUT', input: text });
  }, []);

  const setClarification = useCallback((text: string) => {
    dispatch({ type: 'SET_CLARIFICATION', clarification: text });
  }, []);

  const addReflectionAcknowledgment = useCallback((text: string) => {
    dispatch({
      type: 'ADD_MESSAGE',
      message: { type: 'reflection_acknowledgment', text, id: generateId() },
    });
    dispatch({ type: 'SET_STAGE', stage: 'reflection_acknowledged' });
  }, []);

  // The person tapped "None of these speak to me": record it and let the companion reply.
  const declineVoices = useCallback(() => {
    dispatch({
      type: 'ADD_MESSAGE',
      message: { type: 'voices_declined', id: generateId() },
    });
    dispatch({ type: 'SET_STAGE', stage: 'generating_acknowledgment' });
  }, []);

  // A single voice the companion brought. It is not the person's chosen voice,
  // so selectedVoice is left alone.
  const addOfferedVoice = useCallback((voice: Passage) => {
    dispatch({
      type: 'ADD_MESSAGE',
      message: { type: 'offered_voice', voice, id: generateId() },
    });
    dispatch({ type: 'ADD_SHOWN_THINKERS', thinkers: [voice.thinker] });
    dispatch({ type: 'SET_STAGE', stage: 'reflection_acknowledged' });
  }, []);

  const addVoicesIntro = useCallback((text: string) => {
    dispatch({
      type: 'ADD_MESSAGE',
      message: { type: 'voices_intro', text, id: generateId() },
    });
  }, []);

  const showVoiceCards = useCallback((voices: Passage[]) => {
    dispatch({ type: 'SET_STAGE', stage: 'showing_voices' });
    dispatch({
      type: 'ADD_MESSAGE',
      message: { type: 'voice_cards', voices, id: generateId() },
    });
  }, []);

  const selectVoice = useCallback((voice: Passage) => {
    // Remove voice_cards message and add selected_voice
    const voiceCardsId = state.messages.find((m) => m.type === 'voice_cards')?.id;
    if (voiceCardsId) {
      dispatch({ type: 'REMOVE_MESSAGE', id: voiceCardsId });
    }
    dispatch({ type: 'SELECT_VOICE', voice });
    dispatch({
      type: 'ADD_MESSAGE',
      message: { type: 'selected_voice', voice, expanded: true, id: generateId() },
    });
  }, [state.messages]);

  const expandVoice = useCallback((expanded: boolean) => {
    dispatch({ type: 'EXPAND_VOICE', expanded });
  }, []);

  const seeAnotherVoice = useCallback(() => {
    dispatch({ type: 'RESET_TO_VOICES' });
    // Re-add the voice cards
    const voiceCardsMsg = state.messages.find((m) => m.type === 'selected_voice');
    if (voiceCardsMsg && voiceCardsMsg.type === 'selected_voice') {
      // We need to get the original voices - they should be stored somewhere
      // For now, this will be handled by the parent component
    }
  }, [state.messages]);

  const setAvailableVoices = useCallback((voices: Passage[]) => {
    dispatch({ type: 'SET_AVAILABLE_VOICES', voices });
  }, []);

  const startOver = useCallback(() => {
    dispatch({ type: 'RESET_CHAT' });
  }, []);

  const setLoading = useCallback((isLoading: boolean, text?: string) => {
    if (isLoading) {
      dispatch({
        type: 'ADD_MESSAGE',
        message: { type: 'loading', text, id: 'loading' },
      });
    } else {
      dispatch({ type: 'REMOVE_MESSAGE', id: 'loading' });
    }
  }, []);

  const setSaved = useCallback((saved: boolean) => {
    dispatch({ type: 'SET_SAVED', saved });
  }, []);

  const setError = useCallback((error: string | null) => {
    dispatch({ type: 'SET_ERROR', error });
  }, []);

  const addShownThinkers = useCallback((thinkers: string[]) => {
    dispatch({ type: 'ADD_SHOWN_THINKERS', thinkers });
  }, []);

  const setStage = useCallback((stage: ChatStage) => {
    dispatch({ type: 'SET_STAGE', stage });
  }, []);

  const setJournalEntryId = useCallback((id: string | null) => {
    dispatch({ type: 'SET_JOURNAL_ENTRY_ID', id });
  }, []);

  const restoreFromEntry = useCallback((entry: JournalEntry) => {
    dispatch({ type: 'RESTORE_FROM_ENTRY', entry });
  }, []);

  // Helper to build conversation data for saving
  const getConversationData = useCallback((): ConversationData => {
    // Convert ChatMessages to ConversationMessages (strip internal IDs, add timestamps)
    const messages: ConversationMessage[] = state.messages
      .filter(msg => msg.type !== 'loading') // Exclude loading messages
      .map((msg): ConversationMessage => {
        const timestamp = new Date().toISOString();
        switch (msg.type) {
          case 'greeting':
            return msg.question ? { type: 'greeting', text: msg.text, question: msg.question, timestamp } : { type: 'greeting', text: msg.text, timestamp };
          case 'user_input':
            return { type: 'user_input', text: msg.text, timestamp };
          case 'clarifying_question':
            return { type: 'clarifying_question', text: msg.text, acknowledgment: msg.acknowledgment, timestamp };
          case 'user_response':
            return { type: 'user_response', text: msg.text, timestamp };
          case 'voices_intro':
            return { type: 'voices_intro', text: msg.text, timestamp };
          case 'voice_cards':
            return { type: 'voice_cards', voices: msg.voices, timestamp };
          case 'selected_voice':
            return { type: 'selected_voice', voice: msg.voice, timestamp };
          case 'reflection_acknowledgment':
            return { type: 'reflection_acknowledgment', text: msg.text, timestamp };
          case 'voices_declined':
            return { type: 'voices_declined', timestamp };
          case 'offered_voice':
            return { type: 'offered_voice', voice: msg.voice, timestamp };
          default:
            return { type: 'greeting', text: '', timestamp };
        }
      });

    return {
      messages,
      stage: state.stage,
      userInput: state.userInput,
      clarification: state.clarification,
      selectedVoice: state.selectedVoice,
      availableVoices: state.availableVoices,
      shownThinkers: state.shownThinkers,
      savedAt: new Date().toISOString(),
      isComplete: state.selectedVoice !== null,
    };
  }, [state]);

  const value: ChatContextValue = {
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
    expandVoice,
    seeAnotherVoice,
    setAvailableVoices,
    startOver,
    setLoading,
    setSaved,
    setError,
    addShownThinkers,
    setStage,
    setJournalEntryId,
    restoreFromEntry,
    getConversationData,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

// Hook
export function useChat() {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error('useChat must be used within a ChatProvider');
  }
  return context;
}

export { generateId, getGreeting };
