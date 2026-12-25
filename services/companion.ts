/**
 * Helpers for the open conversation that follows the first set of voice cards.
 *
 * Kept free of app imports (types only) so they can be run on their own:
 * - buildCompanionTranscript turns the chat so far into the text the model reads
 * - parseCompanionReply splits the model's answer into its own words and,
 *   when it brought one, a single voice
 */

import type { Passage } from './ai';

/** Marker the model puts on its own line before the JSON for a voice it brings. */
export const VOICE_MARKER = '===VOICE===';

const TRADITIONS: Passage['tradition'][] = [
  'stoicism',
  'christianity',
  'buddhism',
  'sufism',
  'taoism',
  'judaism',
];

/** The parts of a chat message the transcript needs (live and saved messages both fit). */
export type TranscriptMessage =
  | { type: 'greeting' | 'voices_intro' | 'loading' | 'voices_declined'; text?: string; question?: string }
  | { type: 'user_input' | 'user_response' | 'reflection_acknowledgment'; text: string }
  | { type: 'clarifying_question'; text: string; acknowledgment?: string }
  | { type: 'voice_cards'; voices: Passage[] }
  | { type: 'selected_voice' | 'offered_voice'; voice: Passage };

// The same words as FALLBACK_VOICES_INTRO in services/prompts.ts (a test
// checks they match); repeated here so this file stays free of imports.
const FIXED_VOICES_INTRO = 'Here are some voices that might speak to your situation:';

/** Longest lead-in sentence that is shown. Longer than asked for (25 words) to allow some slack. */
const MAX_VOICES_INTRO_LENGTH = 220;

/**
 * The companion's sentence before the four voices, as the AI returned it, or
 * null when it is missing, empty or far too long. The caller then shows the
 * fixed line instead.
 */
export function voicesIntroFrom(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text || text.length > MAX_VOICES_INTRO_LENGTH) return null;
  return text;
}

const describeVoice = (voice: Passage) => `${voice.thinker} (${voice.tradition}): "${voice.text}"`;

const describeCards = (voices: Passage[]) =>
  `[Pania showed these voices as cards:\n${voices.map((v) => `- ${describeVoice(v)}`).join('\n')}]`;

/**
 * The whole conversation so far, in order, as plain text for the model.
 * `cards` is the set of voice cards shown; it is used when the cards are no
 * longer in the message list (choosing a voice replaces them with that voice).
 */
export function buildCompanionTranscript(messages: TranscriptMessage[], cards: Passage[] = []): string {
  const lines: string[] = [];
  let cardsDescribed = false;

  for (const message of messages) {
    switch (message.type) {
      case 'user_input':
        lines.push(`Person (what they first wrote): ${message.text}`);
        break;
      case 'user_response':
        lines.push(`Person: ${message.text}`);
        break;
      case 'clarifying_question':
        lines.push(`Companion: ${[message.acknowledgment, message.text].filter(Boolean).join(' ')}`);
        break;
      case 'reflection_acknowledgment':
        lines.push(`Companion: ${message.text}`);
        break;
      case 'voice_cards':
        lines.push(describeCards(message.voices));
        cardsDescribed = true;
        break;
      case 'voices_declined':
        if (!cardsDescribed && cards.length > 0) {
          lines.push(describeCards(cards));
          cardsDescribed = true;
        }
        lines.push('[The person tapped "None of these speak to me".]');
        break;
      case 'selected_voice':
        if (!cardsDescribed && cards.length > 0) {
          lines.push(describeCards(cards));
          cardsDescribed = true;
        }
        lines.push(
          `[The person chose this voice: ${describeVoice(message.voice)}${
            message.voice.reflectionQuestion
              ? ` It was shown with the question: "${message.voice.reflectionQuestion}"`
              : ''
          }]`
        );
        break;
      case 'offered_voice':
        lines.push(
          `[The companion brought this voice: ${describeVoice(message.voice)}${
            message.voice.reflectionQuestion
              ? ` It was shown with the question: "${message.voice.reflectionQuestion}"`
              : ''
          }]`
        );
        break;
      case 'voices_intro':
        // The companion's own sentence before the voices (build 16). The fixed
        // line it replaced says nothing, so that one is left out.
        if (message.text && message.text.trim() !== FIXED_VOICES_INTRO) {
          lines.push(`Companion: ${message.text.trim()}`);
        }
        break;
      case 'greeting':
        // The fixed greeting says nothing. One written from what Pania
        // remembers (PAN-73) is something the companion said, so it is read back.
        if (message.question && message.question.trim()) {
          lines.push(`Companion (greeting, before the person had written anything): ${message.question.trim()}`);
        }
        break;
      default:
        // loading: nothing the model needs
        break;
    }
  }

  return lines.join('\n\n');
}

export interface CompanionReply {
  /** The companion's own words. Plain text, so it can later be shown as it arrives. */
  text: string;
  /** A single voice the companion chose to bring, if any. */
  voice: Passage | null;
}

const normalise = (name: string) => name.trim().toLowerCase();

/**
 * Split the model's answer into its words and an optional voice.
 * A voice that is malformed, or from a thinker already shown, is dropped and
 * the words are kept. Throws only when there is nothing usable at all.
 */
export function parseCompanionReply(raw: string, shownThinkers: string[] = []): CompanionReply {
  const markerAt = raw.indexOf(VOICE_MARKER);
  const text = (markerAt === -1 ? raw : raw.slice(0, markerAt)).trim();

  let voice: Passage | null = null;
  if (markerAt !== -1) {
    const jsonMatch = raw.slice(markerAt + VOICE_MARKER.length).match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const candidate = JSON.parse(jsonMatch[0]) as Partial<Passage>;
        const tradition = normalise(String(candidate.tradition ?? '')) as Passage['tradition'];
        const thinker = String(candidate.thinker ?? '').trim();
        const quote = String(candidate.text ?? '').trim();
        const alreadyShown = shownThinkers.some((shown) => normalise(shown) === normalise(thinker));
        if (thinker && quote && TRADITIONS.includes(tradition) && !alreadyShown) {
          voice = {
            id: `offered-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            tradition,
            thinker,
            thinkerDates: candidate.thinkerDates ? String(candidate.thinkerDates) : undefined,
            role: String(candidate.role ?? ''),
            text: quote,
            source: candidate.source ? String(candidate.source) : undefined,
            context: String(candidate.context ?? ''),
            reflectionQuestion: String(candidate.reflectionQuestion ?? ''),
          };
        }
      } catch {
        // Unreadable voice: keep the words, drop the voice.
      }
    }
  }

  if (!text && !voice) {
    throw new Error('Companion reply was empty');
  }
  return { text, voice };
}

/**
 * What may be shown while a reply is still arriving: the companion's words only.
 * Everything from the voice marker on is hidden, and so is any trailing text
 * that could turn out to be the start of the marker once more arrives.
 */
export function visibleCompanionText(partial: string): string {
  const markerAt = partial.indexOf(VOICE_MARKER);
  if (markerAt !== -1) return partial.slice(0, markerAt).trim();

  let end = partial.length;
  for (let length = Math.min(VOICE_MARKER.length - 1, partial.length); length > 0; length--) {
    if (partial.endsWith(VOICE_MARKER.slice(0, length))) {
      end = partial.length - length;
      break;
    }
  }
  // The end is left untrimmed so a reader can tell a finished word (followed by
  // a space) from one that is still arriving.
  return partial.slice(0, end).trimStart();
}

/**
 * Reads Anthropic's event stream a piece at a time. Feed it each chunk of the
 * response as it arrives; it returns the new reply text found in that chunk.
 * Throws if the stream reports an error.
 */
export function createSseTextReader() {
  let buffer = '';
  let done = false;

  const readLine = (line: string): string => {
    if (done || !line.startsWith('data: ')) return '';
    const data = line.slice(6).trim();
    if (data === '[DONE]') {
      done = true;
      return '';
    }
    let event: { type?: string; error?: { message?: string }; delta?: { type?: string; text?: string } };
    try {
      event = JSON.parse(data);
    } catch {
      return '';
    }
    if (event.type === 'error') {
      throw new Error(`Anthropic stream error: ${event.error?.message || 'unknown'}`);
    }
    if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
      return event.delta.text ?? '';
    }
    return '';
  };

  return {
    /** Add a chunk; returns the reply text it completed. */
    push(chunk: string): string {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      return lines.map(readLine).join('');
    },
    /** Call once the stream has ended, for a last line with no line break after it. */
    flush(): string {
      const rest = buffer;
      buffer = '';
      return readLine(rest);
    },
  };
}
