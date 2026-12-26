import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';
import { buildUsageRow, createUsageReader, readCounts, type TokenCounts } from '../_shared/usage.ts';

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';

const DEFAULT_MODEL = 'claude-sonnet-5-5';

// Supabase's runtime keeps the function alive for work handed to waitUntil
// after the reply has been sent. Absent when run elsewhere (tests, local).
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

// What each request cost (PAN-75). One line per request in `ai_usage`: which
// account, which model, how many tokens went in and out, and the cost. Counts
// only: nothing the person wrote and nothing the AI said is written or logged.
//
// The table is closed to the app, so it is written with the service key, which
// Supabase gives every function. This is the only thing that key is used for.
// deno-lint-ignore no-explicit-any
let usageClient: ReturnType<typeof createClient<any>> | null = null;
function getUsageClient() {
  if (usageClient) return usageClient;
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return null;
  usageClient = createClient<any>(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return usageClient;
}

/**
 * Write one line to the cost log, after the reply is on its way. It can never
 * fail a request or slow a reply: any problem is logged (without content) and
 * dropped.
 */
function recordUsage(input: {
  userId: string;
  model: string;
  kind: unknown;
  conversationId: unknown;
  counts: TokenCounts | null;
  complete: boolean;
}) {
  if (!input.counts) return; // Nothing was reported, so nothing is known.
  const counts = input.counts;
  const write = (async () => {
    try {
      const client = getUsageClient();
      if (!client) {
        console.error('Cost log: service key not available, request not recorded');
        return;
      }
      const { error } = await client.from('ai_usage').insert(buildUsageRow({ ...input, counts }));
      if (error) console.error('Cost log: could not record request:', error.message);
    } catch (err) {
      console.error('Cost log: could not record request:', err instanceof Error ? err.message : 'unknown error');
    }
  })();
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(write);
}

Deno.serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // Verify the user is authenticated
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: authError } = await supabaseClient.auth.getUser();
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Parse the request body
    // `kind` and `conversation` are labels for the cost log only. They are
    // never sent to Anthropic, and anything but a fixed word and a random id
    // is dropped before it is recorded.
    const { system, messages, model, max_tokens, stream, kind, conversation } = await req.json();

    if (!system || !messages) {
      return new Response(
        JSON.stringify({ error: 'Missing required fields: system, messages' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Call Anthropic API with server-side key
    const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!anthropicKey) {
      return new Response(
        JSON.stringify({ error: 'AI service not configured' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const resolvedModel = model || DEFAULT_MODEL;
    const anthropicBody: Record<string, unknown> = {
      model: resolvedModel,
      max_tokens: max_tokens || 1024,
      system,
      messages,
    };
    if (resolvedModel === DEFAULT_MODEL) {
      // Sonnet 5.5 thinks before answering by default, which adds latency and
      // counts toward max_tokens. These are short chat replies, so use the
      // lowest thinking setting and a moderate effort level.
      anthropicBody.thinking = { type: 'between_tools' };
      anthropicBody.output_config = { effort: 'medium' };
    }
    if (stream) {
      anthropicBody.stream = true;
    }

    const anthropicResponse = await fetch(ANTHROPIC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': anthropicKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(anthropicBody),
    });

    if (!anthropicResponse.ok) {
      const errorText = await anthropicResponse.text();
      console.error('Anthropic API error:', anthropicResponse.status, errorText);
      return new Response(
        JSON.stringify({ error: `AI service error: ${anthropicResponse.status}` }),
        { status: anthropicResponse.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Streaming: pass Anthropic's reply to the app exactly as it arrives,
    // reading the token counts off it as it goes by.
    if (stream && anthropicResponse.body) {
      const usage = createUsageReader();
      const upstream = anthropicResponse.body.getReader();
      let recorded = false;
      const finish = () => {
        if (recorded) return;
        recorded = true;
        const seen = usage.result();
        recordUsage({
          userId: user.id,
          model: seen.model ?? resolvedModel,
          kind,
          conversationId: conversation,
          counts: seen.counts,
          complete: seen.complete,
        });
      };
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const { done, value } = await upstream.read();
            if (done) {
              finish();
              controller.close();
              return;
            }
            usage.push(value);
            controller.enqueue(value);
          } catch (err) {
            finish();
            controller.error(err);
          }
        },
        // The app stopped listening (the person left, or time ran out).
        // Record what is known and stop the AI too.
        cancel(reason) {
          finish();
          return upstream.cancel(reason);
        },
      });
      return new Response(body, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
        },
      });
    }

    const data = await anthropicResponse.json();

    recordUsage({
      userId: user.id,
      model: typeof data?.model === 'string' ? data.model : resolvedModel,
      kind,
      conversationId: conversation,
      counts: data?.usage ? readCounts(data.usage) : null,
      complete: true,
    });

    return new Response(
      JSON.stringify(data),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    console.error('Edge function error:', err);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
