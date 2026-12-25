-- Key marker (PAN-65, Stage 2).
--
-- One row per account, written once by the first phone that makes the
-- account's encryption key. It answers one question for every other phone:
-- "has a key already been made for this account?"
--
-- `check_encrypted` is a short fixed test phrase encrypted on the device with
-- that key (AES-256-GCM). It is never the key, and it says nothing about the
-- person. A phone that holds the right key can open it; the server cannot.
--
-- Why it exists: before this, a phone decided whether to make a key by
-- looking for encrypted journal entries. A brand-new account has none, so two
-- phones signing in at the same time could each make a different key, and an
-- account with a remembered note but no entries looked brand new on a second
-- phone. With the marker, the database itself lets only one phone go first
-- (the primary key refuses a second row), and every later phone sees the row
-- and waits for iCloud Keychain to deliver the key instead of making one.
--
-- There is on purpose no UPDATE and no DELETE rule: once written, the marker
-- cannot be changed or removed by the app. It goes only when the account goes.
--
-- Safe to run on a database that already has data, and safe to run twice:
-- every statement only adds what is missing. Nothing existing is changed or
-- removed. Existing accounts have no row until the app writes one for them.

CREATE TABLE IF NOT EXISTS public.account_key_marker (
  -- The row goes when the account goes.
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Ciphertext only (base64). Bounded so the row cannot be used to store
  -- anything else.
  check_encrypted TEXT NOT NULL CHECK (char_length(check_encrypted) BETWEEN 1 AND 512),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.account_key_marker ENABLE ROW LEVEL SECURITY;

-- Each person can read their own row and write it once. Nothing else.
DO $$
DECLARE
  wanted RECORD;
BEGIN
  FOR wanted IN
    SELECT * FROM (VALUES
      ('Users can view own key marker', 'SELECT', 'auth.uid() = user_id', NULL),
      ('Users can insert own key marker', 'INSERT', NULL, 'auth.uid() = user_id')
    ) AS p(policy_name, command, using_clause, check_clause)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'account_key_marker'
        AND policyname = wanted.policy_name
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.account_key_marker FOR %s %s %s',
        wanted.policy_name,
        wanted.command,
        CASE WHEN wanted.using_clause IS NULL THEN '' ELSE 'USING (' || wanted.using_clause || ')' END,
        CASE WHEN wanted.check_clause IS NULL THEN '' ELSE 'WITH CHECK (' || wanted.check_clause || ')' END
      );
    END IF;
  END LOOP;
END
$$;

-- Signed-in people only, and only reading and adding. People who are not
-- signed in get nothing at all.
REVOKE ALL ON TABLE public.account_key_marker FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.account_key_marker TO authenticated;
