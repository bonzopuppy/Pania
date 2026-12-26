-- What the service costs to run (PAN-75, Launch step 1).
--
-- One row for every request the app makes to the AI, written by the server
-- function that passes those requests on (`claude-proxy`). A row says which
-- account asked, when, which AI model answered, how much text went in and came
-- out AS COUNTS ONLY, and what that cost in US dollars at Anthropic's
-- published prices.
--
-- What is never in a row: anything a person wrote, anything the counselor
-- said, the remembered note, or the id of a journal entry. `kind` can only be
-- one of a few fixed words and `conversation_id` is a random number the app
-- makes up for each conversation; neither can carry text.
--
-- What a row does show, and we say so plainly in docs/specs/security.md: that
-- an account used the AI at a given time, and roughly how much text was
-- involved. That is the price of knowing what a person costs to serve.
--
-- Who can see it: nobody through the app. Row level security is on with no
-- rules, and the app's two roles (signed-out and signed-in) have no rights on
-- the table or the reports at all. Only the server function, which holds the
-- service key, writes rows; only the project owner in the Supabase dashboard
-- (and later David's private dashboard, PAN-85) reads them.
--
-- When an account is deleted its rows stay, with the link to the account
-- removed (ON DELETE SET NULL), so the totals stay right. Decided by David on
-- 2026-12-26. What is left says only "some request cost this much on this
-- day".
--
-- Safe to run on a database that already has data, and safe to run twice:
-- every statement only adds what is missing. Nothing existing is changed or
-- removed.

CREATE TABLE IF NOT EXISTS public.ai_usage (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Whose request it was. Emptied, not deleted, when the account goes.
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Which AI model answered, for example "claude-sonnet-5-5".
  model TEXT NOT NULL CHECK (char_length(model) BETWEEN 1 AND 64),
  -- What the request was for. One fixed lowercase word, or empty for requests
  -- from versions of the app that do not say (build 18 and earlier).
  kind TEXT CHECK (kind ~ '^[a-z_]{1,24}$'),
  -- A random number the app makes up per conversation, so one conversation's
  -- requests can be added up. Not a journal entry's id. Empty for build 18
  -- and earlier.
  conversation_id UUID,
  -- Counts of tokens (pieces of text), as Anthropic reports them.
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cache_write_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
  cache_read_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  -- US dollars at the published price on the day of the request. Empty when
  -- the model's price was not known to the server; the counts are still here.
  cost_usd NUMERIC(12, 6) CHECK (cost_usd >= 0),
  -- False when the reply was cut off (the person left, or time ran out). The
  -- counts are then what was known at that moment, so the cost is a floor.
  complete BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS ai_usage_created_at_idx ON public.ai_usage (created_at);
CREATE INDEX IF NOT EXISTS ai_usage_user_created_idx ON public.ai_usage (user_id, created_at);

-- Row level security on, and on purpose no rules: the app can neither read
-- nor write this table. The server function's service key is not subject to
-- these rules.
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_usage FROM PUBLIC, anon, authenticated;
-- The server function may add rows and the owner's tools may read them.
-- Rows are never changed or removed through it.
GRANT SELECT, INSERT ON public.ai_usage TO service_role;

-- ---------------------------------------------------------------------------
-- Reports. Days and months are in Pacific time, where David is.
--
-- `security_invoker` makes each report obey the table's own rules for whoever
-- is asking, so it cannot be used as a way around them; the app's roles are
-- shut out here as well.
-- ---------------------------------------------------------------------------

-- 1. The total per day.
CREATE OR REPLACE VIEW public.ai_cost_by_day
WITH (security_invoker = true) AS
SELECT
  (created_at AT TIME ZONE 'America/Los_Angeles')::date AS day,
  COUNT(*) AS requests,
  COUNT(DISTINCT user_id) AS people,
  ROUND(SUM(cost_usd), 4) AS cost_usd,
  SUM(input_tokens) AS input_tokens,
  SUM(output_tokens) AS output_tokens,
  COUNT(*) FILTER (WHERE cost_usd IS NULL) AS requests_without_a_price
FROM public.ai_usage
GROUP BY 1;

-- One row per conversation, used by the next report and useful by itself.
--
-- A conversation is the app's random number when it sent one. For requests
-- without it (build 18 and earlier), requests from the same account with no
-- more than 30 minutes between them count as one conversation. That is an
-- estimate, and `estimated` says so.
CREATE OR REPLACE VIEW public.ai_cost_conversations
WITH (security_invoker = true) AS
WITH gaps AS (
  SELECT
    u.*,
    CASE
      WHEN LAG(created_at) OVER (PARTITION BY user_id ORDER BY created_at, id) IS NULL
        OR created_at - LAG(created_at) OVER (PARTITION BY user_id ORDER BY created_at, id) > INTERVAL '30 minutes'
      THEN 1 ELSE 0
    END AS starts_sitting
  FROM public.ai_usage u
),
sittings AS (
  SELECT
    gaps.*,
    SUM(starts_sitting) OVER (PARTITION BY user_id ORDER BY created_at, id) AS sitting
  FROM gaps
)
SELECT
  COALESCE(conversation_id::text, COALESCE(user_id::text, 'deleted') || ':' || sitting) AS conversation,
  (conversation_id IS NULL) AS estimated,
  MIN(created_at) AS started_at,
  COUNT(*) AS requests,
  ROUND(SUM(cost_usd), 6) AS cost_usd
FROM sittings
GROUP BY 1, 2;

-- 2. The cost of an average conversation, month by month.
CREATE OR REPLACE VIEW public.ai_cost_per_conversation
WITH (security_invoker = true) AS
SELECT
  DATE_TRUNC('month', started_at AT TIME ZONE 'America/Los_Angeles')::date AS month,
  COUNT(*) AS conversations,
  ROUND(AVG(cost_usd), 4) AS average_cost_usd,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY cost_usd))::numeric, 4) AS typical_cost_usd,
  ROUND(MAX(cost_usd), 4) AS highest_cost_usd,
  ROUND(AVG(requests), 1) AS average_requests,
  COUNT(*) FILTER (WHERE estimated) AS estimated_conversations
FROM public.ai_cost_conversations
GROUP BY 1;

-- 3. The cost of an average person, month by month. Requests whose account
-- has since been deleted are left out here (there is no person to count them
-- under); they are still in the daily totals.
CREATE OR REPLACE VIEW public.ai_cost_per_person
WITH (security_invoker = true) AS
WITH per_person AS (
  SELECT
    DATE_TRUNC('month', created_at AT TIME ZONE 'America/Los_Angeles')::date AS month,
    user_id,
    SUM(cost_usd) AS cost_usd,
    COUNT(*) AS requests
  FROM public.ai_usage
  WHERE user_id IS NOT NULL
  GROUP BY 1, 2
)
SELECT
  month,
  COUNT(*) AS people,
  ROUND(SUM(cost_usd), 4) AS total_cost_usd,
  ROUND(AVG(cost_usd), 4) AS average_cost_usd,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY cost_usd))::numeric, 4) AS typical_cost_usd,
  ROUND(MAX(cost_usd), 4) AS highest_cost_usd,
  ROUND(AVG(requests), 1) AS average_requests
FROM per_person
GROUP BY 1;

REVOKE ALL ON public.ai_cost_by_day FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_cost_conversations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_cost_per_conversation FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ai_cost_per_person FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.ai_cost_by_day TO service_role;
GRANT SELECT ON public.ai_cost_conversations TO service_role;
GRANT SELECT ON public.ai_cost_per_conversation TO service_role;
GRANT SELECT ON public.ai_cost_per_person TO service_role;
