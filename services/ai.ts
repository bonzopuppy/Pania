/**
 * AI Service for Pania
 * Handles communication with Claude API via Supabase Edge Function proxy
 */

import { supabase } from './supabase';
import { anonymize } from './anonymize';
import { getUserName } from './storage';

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

export interface ReflectionAcknowledgmentResponse {
  acknowledgment: string;
}

export interface IntentClassificationResponse {
  intent: 'wants_more_voices' | 'continue_reflecting';
  confidence: number;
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

const INTENT_CLASSIFICATION_PROMPT = `You are a text classifier for a spiritual reflection app.

Context: The system just asked the user "Would you like to hear more voices on this?"

Classify the user's response into ONE of these categories:
- "wants_more_voices": User wants to see more passages (e.g., "yes", "sure", "more please", "I'd like that", "absolutely", "why not")
- "continue_reflecting": User wants to continue their current reflection or is sharing more thoughts (e.g., "let me think", "not yet", "I'm still processing", or any substantive reflection text)

Respond in JSON only — no markdown, no explanation:
{"intent": "wants_more_voices", "confidence": 0.95}`;

// Default model for wisdom, clarifying questions and reflections.
// Sonnet 5.5 does not accept assistant prefill, so those calls rely on the
// "Respond in JSON only" prompts plus parseJSON.
const DEFAULT_MODEL = 'claude-sonnet-5-5';

// Time limits. Without these a stalled connection leaves the user watching a
// spinner until the phone or the server gives up, which can take minutes.
const TIMEOUT_MS = {
  clarify: 30_000,
  wisdom: 60_000, // four passages, the longest reply
  acknowledgment: 30_000,
  intent: 15_000,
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

  private async callClaude(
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
      },
      signal: options?.signal,
    });

    if (error) {
      throw new Error(`AI proxy error: ${error.message}`);
    }

    if (data?.error) {
      throw new Error(`AI service error: ${data.error}`);
    }

    // Newer models can return non-text blocks first, so find the text block by type
    const text: string = (data.content ?? [])
      .filter((block: { type: string }) => block.type === 'text')
      .map((block: { text: string }) => block.text)
      .join('');
    // When using prefill, prepend it to the response to get the complete output
    return options?.prefill ? options.prefill + text : text;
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

    // Parse SSE events and accumulate text deltas
    let accumulated = '';
    const lines = sseText.split('\n');
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const eventData = line.slice(6);
      if (eventData === '[DONE]') break;
      try {
        const event = JSON.parse(eventData);
        if (event.type === 'error') {
          throw new Error(`Anthropic stream error: ${event.error?.message || 'unknown'}`);
        }
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
          accumulated += event.delta.text;
        }
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }

    return options?.prefill ? options.prefill + accumulated : accumulated;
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

  async getReflectionAcknowledgment(
    userInput: string,
    selectedVoice: Passage,
    reflection: string
  ): Promise<ReflectionAcknowledgmentResponse> {
    const [safeInput, safeReflection] = await Promise.all([
      this.anonymizeText(userInput),
      this.anonymizeText(reflection),
    ]);
    const systemPrompt = `You are a thoughtful companion helping someone reflect on wisdom.

The user shared: "${safeInput}"
They read this passage from ${selectedVoice.thinker}: "${selectedVoice.text}"
They reflected: "${safeReflection}"

Respond with a brief, warm acknowledgment (2-3 sentences) that:
- Honors their reflection
- Connects it to the wisdom they encountered
- Feels genuine, not formulaic

Then, in a SEPARATE paragraph (use \\n\\n), ask if they'd like to hear more voices on this.

Respond in JSON only — no markdown, no explanation:
{"acknowledgment": "your response with two paragraphs separated by \\n\\n"}`;

    const response = await withTimeout(TIMEOUT_MS.acknowledgment, (signal) =>
      this.callClaudeStreaming(systemPrompt, safeReflection, {
        max_tokens: 2048,
        signal,
      })
    );

    const parsed = this.parseJSON<ReflectionAcknowledgmentResponse>(response);
    if (!parsed?.acknowledgment) {
      throw new Error('Acknowledgment missing from AI reply');
    }
    return parsed;
  }

  async classifyIntent(userMessage: string): Promise<IntentClassificationResponse> {
    const safeMessage = await this.anonymizeText(userMessage);
    const response = await withTimeout(TIMEOUT_MS.intent, (signal) =>
      this.callClaude(INTENT_CLASSIFICATION_PROMPT, safeMessage, {
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 64,
        prefill: '{',
        signal,
      })
    );

    const parsed = this.parseJSON<IntentClassificationResponse>(response);
    if (parsed?.intent !== 'wants_more_voices' && parsed?.intent !== 'continue_reflecting') {
      throw new Error('Intent missing from AI reply');
    }
    return parsed;
  }
}

export const aiService = new AIService();
