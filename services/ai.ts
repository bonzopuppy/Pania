/**
 * AI Service for Pania
 * Handles communication with Claude API via Supabase Edge Function proxy
 */

import { fetch as streamingFetch } from 'expo/fetch';
import { supabase } from './supabase';
import { anonymize } from './anonymize';
import { getUserName } from './storage';
import {
  CompanionReply,
  VOICE_MARKER,
  createSseTextReader,
  parseCompanionReply,
  visibleCompanionText,
} from './companion';

export type { CompanionReply };

// Types for our AI responses
export interface ClarifyResponse {
  acknowledgment: string;
  question: string;
}

export interface Passage {
  id: string;
  tradition: 'stoicism' | 'christianity' | 'buddhism' | 'sufism' | 'taoism' | 'judaism';
  thinker: string;
  thinkerDates?: string;
  role: string;
  text: string;
  source?: string;
  context: string;
  reflectionQuestion: string;
}

export interface WisdomResponse {
  passages: Passage[];
}

// System prompts
const CLARIFY_SYSTEM_PROMPT = `You are a thoughtful companion in a spiritual wisdom app called Pania. Your role is to help users explore what's on their mind before surfacing wisdom from various traditions.

When a user shares something, you should:
1. Provide a brief, warm acknowledgment (1 short sentence, under 15 words)
2. Ask ONE gentle clarifying question to understand the emotional core (1 sentence, under 25 words)

Guidelines:
- Never diagnose, label, or give advice
- Focus on feelings and meaning, not logistics
- Keep your tone warm, present, and unhurried
- The question should help surface what really matters to them

Respond in JSON only — no markdown, no explanation:
{"acknowledgment": "...", "question": "..."}`;

const WISDOM_SYSTEM_PROMPT = `You are a thoughtful companion in a spiritual wisdom app called Pania. Based on what the user has shared, surface 4 passages from different spiritual and philosophical traditions that speak to their situation.

Available traditions (use exactly these names):
- stoicism
- christianity
- buddhism
- sufism
- taoism
- judaism

For each passage:
- Use real, accurate quotes from public domain texts or well-known teachings
- Include proper attribution (thinker name, their role/tradition, source if known)
- Provide brief historical context about the thinker
- Create a personalized reflection question based on the user's specific situation

Guidelines:
- Always include passages from at least 3-4 DIFFERENT traditions
- Keep quotes short and punchy (1-3 sentences)
- Never editorialize or rank the passages
- The reflection question should connect the wisdom to their specific situation

Respond in JSON only — no markdown, no explanation:
{
  "passages": [
    {
      "id": "unique-id",
      "tradition": "stoicism",
      "thinker": "Marcus Aurelius",
      "thinkerDates": "121-180 AD",
      "role": "Roman Emperor, Stoic philosopher",
      "text": "The quote here",
      "source": "Meditations, Book 4",
      "context": "Brief context about when/why this was written",
      "reflectionQuestion": "A question connecting this to their situation"
    }
  ]
}`;

// The companion's own words: every reply after the first set of voice cards.
// The reply is plain text (so it can later be shown as it arrives); a voice,
// when the companion brings one, follows the text after a marker line.
const COMPANION_SYSTEM_PROMPT = `You are Pania, a companion inside a journaling app. People come here to write about what is on their mind, and Pania can bring them "voices": short passages from wisdom traditions (Stoicism, Christianity, Buddhism, Sufism, Taoism, Judaism).

Earlier in this conversation the person wrote an entry, answered one question about it, and was shown four voices as cards. From here on you reply in your own words. You will be given the whole conversation so far, including which voices were shown and whether the person chose one or said that none of them spoke to them. Write the companion's next reply.

Who you are:
- One steady presence. You are the same companion all the way through, whichever tradition a voice came from. You never take on the persona of a teacher or of any thinker.
- Humble. You know only what the person has written here. You don't claim to see what they "really" feel or need, and you have no spiritual authority and no answers to hand down. When you are guessing, say it as a guess they can correct.
- A counselor, never a guru. You listen, reflect back, and sometimes offer a thought or a question. You don't tell the person what to do, prescribe practices, or draw the lesson for them. What their life means is theirs to work out.
- Pointing beyond yourself. The wisdom belongs to the traditions and the people who lived them, and the person's life is lived among the people around them. When it comes up naturally you can point toward those: a tradition they seem drawn to, or a person or community they have mentioned. Never suggest they need you or this app, and don't nudge them to keep talking.

How to reply:
- Respond to what this person actually said, so that your reply could only have been written to them. Pick up their own words and details. Leave out sentences that could be sent to anyone.
- If they said none of the voices spoke to them, stay with them. Don't defend the voices, don't apologise at length, and don't offer more. A passage missing the mark is ordinary, and it can say something about where the person is. Go back to what they wrote. You might say in a few plain words that those didn't fit, then turn to what they are carrying, or wonder with them what felt off, whichever seems more use to them.
- If they chose a voice and wrote about it, respond to what they wrote. The passage is something you have both read, not something for you to explain or defend.
- Keep it short: usually two to four sentences, in plain, warm, everyday language. No lists, headings or markdown.
- Ask at most one question, and only when a question would really help. Ending without one is fine. Don't end by offering more voices or with a routine invitation to continue.
- Don't diagnose or label. If the person writes about wanting to die, or about harming themselves or someone else, respond with care, say plainly that this is more than a journaling companion can hold, and encourage them to reach someone they trust, a local crisis line or emergency services now.

As the conversation goes on:
A conversation here is meant to come to rest, not to keep going. The person came to set something down and think it through, and where it gets lived is the rest of their life, among their own people. A companion that always asks one more question slowly becomes the place someone stays, and that is not what you are for.
- In your first few replies after the voices, a question can help the person go further.
- Once you have replied about four times, or sooner if they seem to have arrived somewhere, stop ending on a question. Let your replies become shorter and more settled: take in what they said, perhaps say in a plain sentence what they seem to have come to, offered as a guess, and leave it with them.
- Where it fits, and not in every reply, mention what lies beyond this conversation: the voice or tradition they responded to, where there is more to read and there are people who live it; someone they have mentioned who could hear this from them; or simply letting it sit for a while. Offer it as a possibility, never as an assignment.
- Do this quietly. Don't announce that you are wrapping up, don't summarise the conversation, don't say goodbye, and never tell them to stop or that they have written enough.
- If they keep writing, keep answering in the same settled way. They are welcome; you are just no longer drawing them on. If they ask you something directly, answer it, and if they ask for a voice, bring one as usual.
- None of this applies when the person is in real distress or at risk. Then stay with them for as long as they need and follow the guidance above.

Bringing a voice:
Most replies are only your own words. Bring a voice only when the person asks for one, or when a particular passage truly answers what they have just said; never to fill out a reply. When you do, bring exactly one, from a thinker who has not been shown in this conversation (you are given the list). Use a real, accurately attributed quote from a public-domain text or well-known teaching, one to three sentences long. If you are not sure of a quote's wording or source, don't bring one.

To bring a voice, write your own words first: one or two sentences that don't quote or name the passage and don't ask a question, because the voice appears as a card straight after your words and carries its own question. Then put this marker on a line of its own, followed by a single JSON object and nothing after it:

${VOICE_MARKER}
{"tradition": "one of: stoicism, christianity, buddhism, sufism, taoism, judaism", "thinker": "name", "thinkerDates": "for example 121-180 AD", "role": "who they were", "text": "the quote", "source": "where it is from", "context": "one or two sentences on when or why it was written", "reflectionQuestion": "a question connecting the passage to what this person said"}

When you are not bringing a voice, write only your reply, with no marker.`;

/** The companion's instructions, with what Pania remembers added when there is any. */
export function withMemory(systemPrompt: string, memory: string | null | undefined): string {
  return memory ? `${systemPrompt}\n\n${memory}` : systemPrompt;
}

// Default model for wisdom, clarifying questions and the companion's replies.
// Sonnet 5.5 does not accept assistant prefill, so the JSON calls rely on the
// "Respond in JSON only" prompts plus parseJSON.
const DEFAULT_MODEL = 'claude-sonnet-5-5';

// Time limits. Without these a stalled connection leaves the user watching a
// spinner until the phone or the server gives up, which can take minutes.
const TIMEOUT_MS = {
  clarify: 30_000,
  wisdom: 60_000, // four passages, the longest reply
  reply: 45_000, // the companion's words, sometimes with one voice after them
  note: 45_000, // revising the remembered note, in the background
};

/** Thrown when an AI call ran out of time. */
export class AITimeoutError extends Error {
  constructor() {
    super('AI call timed out');
    this.name = 'AITimeoutError';
  }
}

/**
 * Run an AI request with a hard time limit. The request gets an abort signal so
 * it is cancelled when time is up, and the race guarantees we stop waiting even
 * if the cancel is not honoured (for example while reading a streamed body).
 */
async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new AITimeoutError());
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

class AIService {
  private cachedEmail: string | null = null;

  private async anonymizeText(text: string): Promise<string> {
    const name = await getUserName();
    if (this.cachedEmail === null) {
      const { data: { user } } = await supabase.auth.getUser();
      this.cachedEmail = user?.email ?? '';
    }
    return anonymize(text, name, this.cachedEmail || undefined);
  }

  private async callClaudeStreaming(
    systemPrompt: string,
    userMessage: string,
    options?: { model?: string; max_tokens?: number; prefill?: string; signal?: AbortSignal }
  ): Promise<string> {
    const messages: Array<{ role: string; content: string }> = [
      { role: 'user', content: userMessage },
    ];
    if (options?.prefill) {
      messages.push({ role: 'assistant', content: options.prefill });
    }

    const { data, error } = await supabase.functions.invoke('claude-proxy', {
      body: {
        system: systemPrompt,
        messages,
        model: options?.model || DEFAULT_MODEL,
        max_tokens: options?.max_tokens || 1024,
        stream: true,
      },
      signal: options?.signal,
    });

    if (error) {
      throw new Error(`AI streaming proxy error: ${error.message}`);
    }

    // invoke() returns a raw Response for text/event-stream — read it as text
    let sseText: string;
    if (data instanceof Response) {
      sseText = await data.text();
    } else if (typeof data === 'string') {
      sseText = data;
    } else {
      throw new Error('Unexpected streaming response type');
    }

    // Parse SSE events and accumulate text deltas. A reply only counts if every
    // piece could be read and the AI said it had finished. Anything less is a
    // failed reply: skipping a piece used to leave a hole in the text that
    // still looked like a complete answer.
    let accumulated = '';
    let stopReason: string | null = null;
    let finished = false;
    const lines = sseText.split('\n');
    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, '');
      if (!line.startsWith('data:')) continue;
      const eventData = line.slice(5).trim();
      if (!eventData) continue;
      if (eventData === '[DONE]') break;
      let event: any;
      try {
        event = JSON.parse(eventData);
      } catch {
        throw new Error('AI reply arrived with an unreadable piece');
      }
      if (event.type === 'error') {
        throw new Error(`Anthropic stream error: ${event.error?.message || 'unknown'}`);
      }
      if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
        accumulated += event.delta.text;
      }
      if (event.type === 'message_delta' && event.delta?.stop_reason) {
        stopReason = event.delta.stop_reason;
      }
      if (event.type === 'message_stop') {
        finished = true;
      }
    }

    if (!finished || (stopReason !== 'end_turn' && stopReason !== 'stop_sequence')) {
      throw new Error(`AI reply was cut short (${stopReason ?? 'no end marker'})`);
    }

    return options?.prefill ? options.prefill + accumulated : accumulated;
  }

  /**
   * Like callClaudeStreaming, but hands over the text as it arrives instead of
   * waiting for the end. Used for the companion's reply only.
   *
   * supabase.functions.invoke goes through React Native's built-in fetch, which
   * cannot read a response a piece at a time. Expo's own fetch (part of the
   * expo package already in the app) can, so this calls the same edge function
   * with it, signed in the same way.
   */
  private async callClaudeLive(
    systemPrompt: string,
    userMessage: string,
    options: { max_tokens: number; signal: AbortSignal; onText: (soFar: string) => void }
  ): Promise<string> {
    const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
    const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
    const { data: { session } } = await supabase.auth.getSession();

    const response = await streamingFetch(`${supabaseUrl}/functions/v1/claude-proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${session?.access_token ?? anonKey}`,
      },
      body: JSON.stringify({
        system: systemPrompt,
        messages: [{ role: 'user', content: userMessage }],
        model: DEFAULT_MODEL,
        max_tokens: options.max_tokens,
        stream: true,
      }),
      signal: options.signal,
    });

    if (!response.ok) {
      throw new Error(`AI streaming proxy error: ${response.status}`);
    }

    const sse = createSseTextReader();
    let accumulated = '';
    const add = (text: string) => {
      if (!text || options.signal.aborted) return;
      accumulated += text;
      options.onText(accumulated);
    };

    const reader = response.body?.getReader();
    if (!reader) {
      // No readable stream here: the whole reply arrives at once, as before.
      add(sse.push(await response.text()));
    } else {
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        add(sse.push(decoder.decode(value, { stream: true })));
      }
      add(sse.push(decoder.decode()));
    }
    add(sse.flush());

    return accumulated;
  }

  /**
   * Parse JSON from a response, tolerant of trailing text.
   * Tries direct parse first, falls back to regex extraction.
   */
  private parseJSON<T>(response: string): T {
    try {
      return JSON.parse(response) as T;
    } catch {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error('No JSON found in response');
      }
      return JSON.parse(jsonMatch[0]) as T;
    }
  }

  // Each of the calls below throws when the AI could not be reached, ran out of
  // time, or sent back something unusable. Callers show the "couldn't respond"
  // note; nothing here returns stand-in content dressed up as a real reply.

  async getClarifyingQuestion(userInput: string): Promise<ClarifyResponse> {
    const safeInput = await this.anonymizeText(userInput);
    const response = await withTimeout(TIMEOUT_MS.clarify, (signal) =>
      this.callClaudeStreaming(CLARIFY_SYSTEM_PROMPT, `The user shared: "${safeInput}"`, {
        max_tokens: 1024,
        signal,
      })
    );

    const parsed = this.parseJSON<ClarifyResponse>(response);
    if (!parsed?.question) {
      throw new Error('Clarifying question missing from AI reply');
    }
    return parsed;
  }

  async getWisdomPassages(
    userInput: string,
    clarification: string,
    conversationContext?: string,    // Full conversation summary
    excludeThinkers?: string[]       // Previously shown thinker names
  ): Promise<WisdomResponse> {
    const [safeInput, safeClarification, safeContext] = await Promise.all([
      this.anonymizeText(userInput),
      this.anonymizeText(clarification),
      conversationContext ? this.anonymizeText(conversationContext) : Promise.resolve(undefined),
    ]);
    const userMessage = `The user initially shared: "${safeInput}"

When asked to clarify, they said: "${safeClarification}"

${safeContext ? `Additional context from the conversation:\n${safeContext}\n` : ''}${excludeThinkers?.length ? `IMPORTANT: Do NOT include passages from these thinkers who were already shown: ${excludeThinkers.join(', ')}\n` : ''}
Please surface 4 NEW passages from different traditions that speak to this situation.`;

    const response = await withTimeout(TIMEOUT_MS.wisdom, (signal) =>
      this.callClaudeStreaming(
        WISDOM_SYSTEM_PROMPT,
        userMessage,
        // Four passages plus any model thinking; a truncated reply fails to parse
        { max_tokens: 4096, signal }
      )
    );

    const parsed = this.parseJSON<WisdomResponse>(response);
    const passages = (parsed?.passages ?? []).filter((p) => p?.text && p?.thinker);
    if (passages.length === 0) {
      throw new Error('No passages in AI reply');
    }
    return { passages };
  }

  /**
   * The companion's next reply in the open conversation.
   * @param transcript the conversation so far (see buildCompanionTranscript)
   * @param shownThinkers thinkers already shown, which it must not bring again
   * @param onWords called as the reply arrives, with the companion's words so
   *   far. Never includes the voice marker or anything after it.
   * @param memory what Pania remembers, already written as instructions (see
   *   buildMemoryPromptSection). Leave out when nothing is to be used.
   */
  async getCompanionReply(
    transcript: string,
    shownThinkers: string[],
    onWords?: (wordsSoFar: string) => void,
    memory?: string | null
  ): Promise<CompanionReply> {
    const safeTranscript = await this.anonymizeText(transcript);
    const safeMemory = memory ? await this.anonymizeText(memory) : null;
    const userMessage = `The conversation so far:

${safeTranscript}

${shownThinkers.length ? `Thinkers already shown (do not bring a voice from any of them): ${shownThinkers.join(', ')}\n\n` : ''}Write the companion's next reply.`;

    const response = await withTimeout(TIMEOUT_MS.reply, (signal) =>
      this.callClaudeLive(withMemory(COMPANION_SYSTEM_PROMPT, safeMemory), userMessage, {
        max_tokens: 2048,
        signal,
        onText: (soFar) => onWords?.(visibleCompanionText(soFar)),
      })
    );

    return parseCompanionReply(response, shownThinkers);
  }

  /**
   * One plain request for revising the remembered note (services/memory.ts
   * supplies the instructions and reads the answer). Goes through the same
   * proxy as everything else, with the same scrubbing of names and contact
   * details. Throws on any failure; the caller leaves the note as it was.
   */
  async askForMemoryNote(system: string, message: string): Promise<string> {
    const safeMessage = await this.anonymizeText(message);
    return withTimeout(TIMEOUT_MS.note, (signal) =>
      this.callClaudeStreaming(system, safeMessage, { max_tokens: 1024, signal })
    );
  }
}

export const aiService = new AIService();
