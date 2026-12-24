-- What Pania remembers (PAN-17, Stage 2).
--
-- One row per person. The only thing in it about the person is
-- `memory_encrypted`: the short remembered note, encrypted on their device
-- with the same key as their journal entries (AES-256-GCM, key in their own
-- iCloud Keychain). The server cannot read it. The other columns say nothing
-- personal: whose row it is, whether remembering is paused, and when the row
-- was made and last changed.
--
-- Which traditions and voices have landed is not stored here at all. The app
-- works that out from the voices chosen in journal_entries.
--
-- Safe to run on a database that already has data, and safe to run twice:
-- every statement only adds what is missing. Nothing existing is changed or
-- removed. Until this has been run the app behaves as if nothing were
-- remembered.

CREATE TABLE IF NOT EXISTS public.companion_memory (
  -- The row goes when the account goes.
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Ciphertext only (base64). NULL until something is remembered.
  memory_encrypted TEXT,
  -- Remembering is on unless the person pauses it. Pausing erases nothing.
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.companion_memory ENABLE ROW LEVEL SECURITY;

-- Each person reaches only their own row. A policy is added only when the
-- table has none of that name.
DO $$
DECLARE
  wanted RECORD;
BEGIN
  FOR wanted IN
    SELECT * FROM (VALUES
      ('Users can view own companion memory', 'SELECT', 'auth.uid() = user_id', NULL),
      ('Users can insert own companion memory', 'INSERT', NULL, 'auth.uid() = user_id'),
      ('Users can update own companion memory', 'UPDATE', 'auth.uid() = user_id', 'auth.uid() = user_id'),
      ('Users can delete own companion memory', 'DELETE', 'auth.uid() = user_id', NULL)
    ) AS p(policy_name, command, using_clause, check_clause)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'companion_memory'
        AND policyname = wanted.policy_name
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.companion_memory FOR %s %s %s',
        wanted.policy_name,
        wanted.command,
        CASE WHEN wanted.using_clause IS NULL THEN '' ELSE 'USING (' || wanted.using_clause || ')' END,
        CASE WHEN wanted.check_clause IS NULL THEN '' ELSE 'WITH CHECK (' || wanted.check_clause || ')' END
      );
    END IF;
  END LOOP;
END
$$;
