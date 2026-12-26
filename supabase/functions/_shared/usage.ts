/**
 * What an AI request cost (PAN-75).
 *
 * Everything here works on counts only. It reads how many tokens (pieces of
 * text) a request used, as reported by Anthropic, and turns that into dollars.
 * It never keeps, returns or logs any of the text itself.
 *
 * No Deno or Supabase imports, so the tests can run it with plain Node
 * (services/__tests__/usage.test.mjs).
 */

/** Token counts for one request, as Anthropic reports them. */
export interface TokenCounts {
  /** Text sent to the AI at the full price. */
  input: number;
  /** Text the AI wrote, including any thinking it did first. */
  output: number;
  /** Text stored for reuse on this request (billed above the input price). */
  cacheWrite: number;
  /** Text reused from an earlier request (billed far below the input price). */
  cacheRead: number;
}

/** Dollars per million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

/**
 * Anthropic's published prices, in US dollars per million tokens.
 * Source: https://platform.claude.com/docs/en/about-claude/pricing
 * Checked on PRICES_CHECKED_ON. When Anthropic changes a price or the app
 * starts using another model, update this table: rows already recorded keep
 * the cost they were given at the time.
 *
 * cacheWrite is the 5-minute rate. Pania does not use caching today, so both
 * cache columns are zero on every request; they are here so the numbers stay
 * right if caching is turned on (PAN-60).
 */
export const PRICES_CHECKED_ON = '2026-12-26';
export const MODEL_PRICES: Record<string, ModelPrice> = {
  // The model the app uses today.
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  // Not used today; listed so a switch is costed from its first request.
  'claude-sonnet-5-6': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  // Claude Haiku 5.5 is left out on purpose: its price depends on how long
  // the request is, which this table cannot express. A Haiku request is
  // recorded with its counts and no cost.
};

/** The price for a model, or null when the model is not in the table. */
export function priceFor(model: string): ModelPrice | null {
  if (Object.prototype.hasOwnProperty.call(MODEL_PRICES, model)) return MODEL_PRICES[model];
  // Dated names such as "claude-sonnet-5-5-20261001" bill as the base model.
  const base = model.replace(/-\d{8}$/, '');
  if (Object.prototype.hasOwnProperty.call(MODEL_PRICES, base)) return MODEL_PRICES[base];
  return null;
}

/**
 * Cost in US dollars, to a millionth of a dollar. Null when the model's price
 * is not known: the counts are still recorded, so the cost can be worked out
 * later.
 */
export function costUsd(model: string, counts: TokenCounts): number | null {
  const price = priceFor(model);
  if (!price) return null;
  const dollars =
    (counts.input * price.input +
      counts.output * price.output +
      counts.cacheWrite * price.cacheWrite +
      counts.cacheRead * price.cacheRead) /
    1_000_000;
  return Math.round(dollars * 1_000_000) / 1_000_000;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

/**
 * Take the counts out of Anthropic's "usage" object. Anything missing or odd
 * counts as zero. `earlier` is what was already known for the same request: a
 * later report replaces only the numbers it carries.
 */
export function readCounts(usage: unknown, earlier?: TokenCounts): TokenCounts {
  const from = (usage && typeof usage === 'object' ? usage : {}) as Record<string, unknown>;
  const base = earlier ?? { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  return {
    input: count(from.input_tokens) ?? base.input,
    output: count(from.output_tokens) ?? base.output,
    cacheWrite: count(from.cache_creation_input_tokens) ?? base.cacheWrite,
    cacheRead: count(from.cache_read_input_tokens) ?? base.cacheRead,
  };
}

export interface StreamedUsage {
  /** Null when the reply never got far enough to report any counts. */
  counts: TokenCounts | null;
  /** The model Anthropic says answered, when it said. */
  model: string | null;
  /** True when the AI said it had finished the reply. */
  complete: boolean;
}

/**
 * Watches a streamed reply go past and picks out the counts. The reply is
 * passed to the person untouched by the caller; this only looks.
 *
 * Anthropic reports the counts twice: once at the start (what was sent) and
 * once near the end (what was written). Only those two kinds of line are
 * opened. Lines carrying the reply's words are skipped without being parsed,
 * and nothing is kept from any line except the numbers and the model's name.
 *
 * It never throws: a line it cannot read is ignored, because a problem with
 * counting must never get in the way of the reply.
 */
export function createUsageReader() {
  const decoder = new TextDecoder();
  let pending = '';
  let counts: TokenCounts | null = null;
  let model: string | null = null;
  let complete = false;

  const readLine = (rawLine: string) => {
    const line = rawLine.replace(/\r$/, '');
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    // Cheap check first, so the lines that carry the reply's words are never parsed.
    const isStart = data.includes('"message_start"');
    const isDelta = data.includes('"message_delta"');
    const isStop = data.includes('"message_stop"');
    if (!isStart && !isDelta && !isStop) return;
    let event: any;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (event?.type === 'message_start') {
      counts = readCounts(event.message?.usage, counts ?? undefined);
      if (typeof event.message?.model === 'string') model = event.message.model.slice(0, 64);
    } else if (event?.type === 'message_delta') {
      if (event.usage) counts = readCounts(event.usage, counts ?? undefined);
    } else if (event?.type === 'message_stop') {
      complete = true;
    }
  };

  const take = (text: string) => {
    pending += text;
    let newline = pending.indexOf('\n');
    while (newline !== -1) {
      readLine(pending.slice(0, newline));
      pending = pending.slice(newline + 1);
      newline = pending.indexOf('\n');
    }
  };

  return {
    /** Hand over the next piece of the reply as it arrives. */
    push(chunk: Uint8Array): void {
      try {
        take(decoder.decode(chunk, { stream: true }));
      } catch {
        // Counting is best effort.
      }
    },
    /** What is known so far. Call once the reply has ended or been cut off. */
    result(): StreamedUsage {
      try {
        take(decoder.decode());
        if (pending) {
          readLine(pending);
          pending = '';
        }
      } catch {
        // Counting is best effort.
      }
      return { counts, model, complete };
    },
  };
}

/**
 * The kinds of request the app makes. The app sends one of these words with
 * each request so cost can be split by what the request was for. Anything
 * else is dropped: this field can only ever hold one of these fixed words,
 * never something a person wrote.
 */
export const REQUEST_KINDS = ['opening', 'voices', 'reply', 'note'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export function cleanKind(value: unknown): RequestKind | null {
  return typeof value === 'string' && (REQUEST_KINDS as readonly string[]).includes(value)
    ? (value as RequestKind)
    : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The random number the app gives each conversation, so the requests of one
 * conversation can be added up. Accepted only in the fixed shape of a random
 * id; anything else is dropped.
 */
export function cleanConversationId(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
}

/** One line of the cost log, ready to be written. Counts and labels only. */
export interface UsageRow {
  user_id: string;
  model: string;
  kind: RequestKind | null;
  conversation_id: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_write_tokens: number;
  cache_read_tokens: number;
  cost_usd: number | null;
  complete: boolean;
}

export function buildUsageRow(input: {
  userId: string;
  model: string;
  kind: unknown;
  conversationId: unknown;
  counts: TokenCounts;
  complete: boolean;
}): UsageRow {
  const model = input.model.slice(0, 64);
  return {
    user_id: input.userId,
    model,
    kind: cleanKind(input.kind),
    conversation_id: cleanConversationId(input.conversationId),
    input_tokens: input.counts.input,
    output_tokens: input.counts.output,
    cache_write_tokens: input.counts.cacheWrite,
    cache_read_tokens: input.counts.cacheRead,
    cost_usd: costUsd(model, input.counts),
    complete: input.complete,
  };
}
