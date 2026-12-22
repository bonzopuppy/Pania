import React, { useState, useRef, useImperativeHandle, forwardRef, useEffect, useId } from 'react';
import {
  View,
  TextInput,
  Pressable,
  StyleSheet,
  Platform,
  InputAccessoryView,
  Keyboard,
  Dimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Fonts, Typography, Spacing, BorderRadius } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import SendIcon from '@/assets/images/icons/send.svg';

// With a hardware keyboard attached, iOS still reports a "keyboard" when the
// input is focused, but only the accessory bar is actually on screen (the keys
// themselves sit below the bottom edge). Any real on-screen keyboard shows far
// more than this margin on top of the bar.
const SOFTWARE_KEYBOARD_MIN_EXTRA_HEIGHT = 100;

// Figma design colors
const FigmaColors = {
  inputBackground: 'rgba(40, 38, 33, 0.48)',
  inputText: '#FFFFFF',
  inputPlaceholder: 'rgba(255, 255, 255, 0.6)',
  sendButtonActive: '#FFFFFF',
  sendButtonInactive: 'rgba(255, 255, 255, 0.4)',
};

interface ChatInputProps {
  onSubmit: (text: string) => void;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}

export interface ChatInputRef {
  setText: (text: string) => void;
  focus: () => void;
}

const ChatInput = forwardRef<ChatInputRef, ChatInputProps>(function ChatInput({
  onSubmit,
  placeholder = 'Type a message...',
  disabled = false,
  autoFocus = false,
}, ref) {
  const [text, setTextState] = useState('');
  // Each chat screen gets its own keyboard bar. Several chat screens can be
  // open at once (one per entry reopened from My Journals), and a shared ID
  // let one screen's input end up with another screen's bar.
  const inputAccessoryId = `chat-input-accessory-${useId()}`;
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const mainInputRef = useRef<TextInput>(null);
  const accessoryInputRef = useRef<TextInput>(null);
  const pendingFocusRef = useRef(false);
  // True once we have seen that there is no on-screen keyboard (a hardware
  // keyboard is attached). The accessory copy of the input is only meant to
  // ride on top of the on-screen keyboard, so without one we drop it and keep
  // the single in-page input. Otherwise both copies show at once.
  const [hasHardwareKeyboard, setHasHardwareKeyboard] = useState(false);
  const hasHardwareKeyboardRef = useRef(false);
  const accessoryHeightRef = useRef(0);
  // The chat screen removes its bottom safe-area padding whenever iOS announces
  // a keyboard, which it also does (with no visible keyboard) when a hardware
  // keyboard is attached. We add that padding back here in that case so the
  // input stays where it rests instead of dropping to the screen edge.
  const [isKeyboardAnnounced, setIsKeyboardAnnounced] = useState(false);
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme() ?? 'light';
  const colors = Colors[colorScheme];
  const fonts = Fonts;

  // Track keyboard visibility
  useEffect(() => {
    // Decide as early as possible (before the keyboard animates in) whether an
    // on-screen keyboard is actually coming up, or just the accessory bar.
    const willShowSub = Keyboard.addListener('keyboardWillShow', (event) => {
      if (Platform.OS !== 'ios') return;
      // Measure what is really on screen: the reported height can include a
      // full keyboard that is parked off the bottom of the screen.
      const visibleHeight = Dimensions.get('screen').height - event.endCoordinates.screenY;
      const extraHeight = visibleHeight - accessoryHeightRef.current;
      const isHardware = extraHeight < SOFTWARE_KEYBOARD_MIN_EXTRA_HEIGHT;
      hasHardwareKeyboardRef.current = isHardware;
      setHasHardwareKeyboard(isHardware);
      setIsKeyboardAnnounced(true);
    });
    const willHideSub = Keyboard.addListener('keyboardWillHide', () => {
      setIsKeyboardAnnounced(false);
    });
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      setIsKeyboardVisible(true);
      if (hasHardwareKeyboardRef.current) {
        // No accessory input to hand focus to; the in-page input keeps it.
        pendingFocusRef.current = false;
        return;
      }
      // If we have a pending focus request, focus the accessory input now
      if (pendingFocusRef.current && Platform.OS === 'ios') {
        setTimeout(() => {
          accessoryInputRef.current?.focus();
          pendingFocusRef.current = false;
        }, 50);
      }
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setIsKeyboardVisible(false);
    });

    return () => {
      willShowSub.remove();
      willHideSub.remove();
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useImperativeHandle(ref, () => ({
    setText: (newText: string) => {
      setTextState(newText);
      // Mark that we want to focus after keyboard appears
      pendingFocusRef.current = true;
      // Focus the main input to bring up keyboard
      setTimeout(() => {
        mainInputRef.current?.focus();
      }, 100);
    },
    focus: () => {
      mainInputRef.current?.focus();
    },
  }));

  const handleSubmit = () => {
    if (text.trim() && !disabled) {
      onSubmit(text.trim());
      setTextState('');
      Keyboard.dismiss();
    }
  };

  const isSubmitDisabled = !text.trim() || disabled;
  const useAccessory = Platform.OS === 'ios';
  const showAccessoryInput = useAccessory && !hasHardwareKeyboard;
  const restoredBottomInset =
    Platform.OS === 'ios' && hasHardwareKeyboard && isKeyboardAnnounced ? insets.bottom : 0;

  const renderInput = (inputRefToUse: React.RefObject<TextInput>) => (
    <View style={styles.inputWrapper}>
      <TextInput
        ref={inputRefToUse}
        value={text}
        onChangeText={setTextState}
        placeholder={placeholder}
        placeholderTextColor={FigmaColors.inputPlaceholder}
        style={[
          styles.textInput,
          {
            color: FigmaColors.inputText,
            fontFamily: fonts?.sans,
          },
        ]}
        maxLength={1000}
        editable={!disabled}
        autoFocus={autoFocus}
        multiline
        cursorColor={FigmaColors.inputText}
        selectionColor={FigmaColors.inputPlaceholder}
        inputAccessoryViewID={useAccessory ? inputAccessoryId : undefined}
      />
      <Pressable
        onPress={handleSubmit}
        disabled={isSubmitDisabled}
        hitSlop={6}
        style={({ pressed }) => [
          styles.sendButton,
          {
            backgroundColor: FigmaColors.sendButtonActive,
            opacity: isSubmitDisabled ? 0.4 : pressed ? 0.8 : 1,
          },
        ]}
      >
        <SendIcon width={20} height={20} />
      </Pressable>
    </View>
  );

  return (
    <>
      <View style={[styles.container, { paddingBottom: Spacing.sm + restoredBottomInset }]}>
        {renderInput(mainInputRef)}
      </View>

      {/* iOS Keyboard Accessory. Its copy of the input is for the on-screen
          keyboard only. With a hardware keyboard the bar stays mounted but
          empty: iOS keeps the bar it was given when the input took focus, and
          removing it from here left an invisible bar sitting on top of the
          in-page input, swallowing taps on the send button. */}
      {useAccessory && (
        <InputAccessoryView nativeID={inputAccessoryId}>
          {showAccessoryInput && (
            <View
              style={styles.accessoryContainer}
              onLayout={(event) => {
                accessoryHeightRef.current = event.nativeEvent.layout.height;
              }}
            >
              {renderInput(accessoryInputRef)}
            </View>
          )}
        </InputAccessoryView>
      )}
    </>
  );
});

export default ChatInput;

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: FigmaColors.inputBackground,
    borderRadius: 24,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.sm,
    paddingVertical: 12,
    minHeight: 56,
    maxHeight: 144,
  },
  textInput: {
    flex: 1,
    fontSize: Typography.reading.fontSize,
    lineHeight: 22,
    minHeight: 22,
    // Five full lines of 22, so a long message never shows a half-cut line.
    maxHeight: 110,
    // One line (22) plus this margin equals the send button (32), so a single
    // line sits on the box's midline and the last line of a long message
    // lines up with the button.
    marginVertical: 5,
    paddingTop: 0,
    paddingBottom: 0,
    textAlignVertical: 'center',
  },
  sendButton: {
    width: 32,
    height: 32,
    borderRadius: BorderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: Spacing.xs,
  },
  accessoryContainer: {
    backgroundColor: 'transparent',
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.xs,
  },
});
