/**
 * AI Service for Pania
 * Handles communication with Claude API via Supabase Edge Function proxy
 */

import { fetch as streamingFetch } from 'expo/fetch';
import * as Crypto from 'expo-crypto';
import { supabase } from './supabase';
import { anonymize } from './anonymize';
import { getUserName } from './storage';
import {
  CompanionReply,
  createSseTextReader,
  parseCompanionReply,
  visibleCompanionText,
  voicesIntroFrom,
} from './companion';
import {
  CLARIFY_SYSTEM_PROMPT,
  COMPANION_SYSTEM_PROMPT,
  WISDOM_SYSTEM_PROMPT,
  buildClarifyMessage,
  buildWisdomMessage,
  parseOpeningStep,
  type ExchangeLine,
  type OpeningStep,
  withMemory,
} from './prompts';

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
  /**
   * The companion's one sentence leading into the voices, or null when the AI
   * did not give a usable one (the fixed line is shown instead).
   */
  intro: string | null;
}

export { withMemory };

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

/**
 * What a request is for. Sent with each request so the server's cost log
 * (PAN-75) can split cost by purpose. A fixed word, never anything written by
 * the person; the server drops any other value.
 */
type RequestKind = 'opening' | 'voices' | 'reply' | 'note';

class AIService {
  private cachedEmail: string | null = null;

  /**
   * A random number for the conversation in progress, so the server can add
   * up what one conversation cost. It is made here, means nothing, and is not
   * the journal entry's id. A new one is made each time a conversation starts.
   */
  private conversationId: string | null = null;

  private costLabels(kind: RequestKind): { kind: RequestKind; conversation?: string } {
    return this.conversationId ? { kind, conversation: this.conversationId } : { kind };
  }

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
    options: { kind: RequestKind; model?: string; max_tokens?: number; prefill?: string; signal?: AbortSignal }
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
        ...this.costLabels(options.kind),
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
        ...this.costLabels('reply'),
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

  /**
   * The opening step (PAN-74): one more question, or ready for the voices
   * with a lead-in.
   * @param exchange what has been said since the first entry (see openingExchange)
   * @param memory what Pania remembers, written for this step (see
   *   buildMemoryPromptSection, use 'opening'). Leave out when nothing is to
   *   be used; the instructions are then exactly as they were without memory.
   * @param greetingQuestion the greeting's question when it was written from
   *   what Pania remembers; leave out for the fixed greeting.
   */
  async getOpeningStep(
    userInput: string,
    exchange: readonly ExchangeLine[] = [],
    memory?: string | null,
    greetingQuestion?: string | null
  ): Promise<OpeningStep> {
    // Nothing has been said back yet, so this is the start of a conversation.
    if (exchange.length === 0) this.conversationId = Crypto.randomUUID();
    const safeInput = await this.anonymizeText(userInput);
    const safeExchange = await Promise.all(
      exchange.map(async (line) => ({ from: line.from, text: await this.anonymizeText(line.text) }))
    );
    const safeMemory = memory ? await this.anonymizeText(memory) : null;
    const response = await withTimeout(TIMEOUT_MS.clarify, (signal) =>
      this.callClaudeStreaming(
        withMemory(CLARIFY_SYSTEM_PROMPT, safeMemory),
        buildClarifyMessage(safeInput, greetingQuestion, safeExchange),
        { kind: 'opening', max_tokens: 1024, signal }
      )
    );

    return parseOpeningStep(this.parseJSON<unknown>(response));
  }

  /**
   * @param clarification what was said between the entry and the voices, as
   *   text (see formatExchange); empty when the companion asked nothing.
   */
  async getWisdomPassages(
    userInput: string,
    clarification: string,
    conversationContext?: string,    // Full conversation summary
    excludeThinkers?: string[],      // Previously shown thinker names
    memory?: string | null           // What Pania remembers, for this step (use 'voices')
  ): Promise<WisdomResponse> {
    const [safeInput, safeClarification, safeContext, safeMemory] = await Promise.all([
      this.anonymizeText(userInput),
      this.anonymizeText(clarification),
      conversationContext ? this.anonymizeText(conversationContext) : Promise.resolve(undefined),
      memory ? this.anonymizeText(memory) : Promise.resolve(null),
    ]);
    const userMessage = buildWisdomMessage(safeInput, safeClarification, safeContext, excludeThinkers);

    const response = await withTimeout(TIMEOUT_MS.wisdom, (signal) =>
      this.callClaudeStreaming(
        withMemory(WISDOM_SYSTEM_PROMPT, safeMemory),
        userMessage,
        // Four passages plus any model thinking; a truncated reply fails to parse
        { kind: 'voices', max_tokens: 4096, signal }
      )
    );

    const parsed = this.parseJSON<{ passages?: Passage[]; intro?: unknown }>(response);
    const passages = (parsed?.passages ?? []).filter((p) => p?.text && p?.thinker);
    if (passages.length === 0) {
      throw new Error('No passages in AI reply');
    }
    return { passages, intro: voicesIntroFrom(parsed?.intro) };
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
   * Also used to write the opening for next time (PAN-73).
   */
  async askForMemoryNote(system: string, message: string): Promise<string> {
    const safeMessage = await this.anonymizeText(message);
    return withTimeout(TIMEOUT_MS.note, (signal) =>
      this.callClaudeStreaming(system, safeMessage, { kind: 'note', max_tokens: 1024, signal })
    );
  }
}

export const aiService = new AIService();
