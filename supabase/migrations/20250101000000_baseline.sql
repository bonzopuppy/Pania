-- Baseline: the tables the app reads and writes (PAN-68).
--
-- Why this exists: the only migration before this one changed a column on
-- journal_entries, a table no migration created. So `supabase start` on a
-- fresh computer failed, and there was no way to run the app against a local
-- database. This file creates what the app needs, worked out from the app's
-- own code (services/journal.ts, services/auth.ts, services/encryption.ts).
-- It mirrors supabase-setup.sql; keep the two in step.
--
-- Safe to run against a database that already has these tables: every
-- statement only adds what is missing. It never replaces an existing table,
-- column, policy, function or trigger, so it cannot alter a database that was
-- set up by hand.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT,
  email TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- journal_entries
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.journal_entries (
  id UUID PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_input TEXT NOT NULL,
  clarification TEXT,
  tradition TEXT,
  thinker TEXT,
  passage_text TEXT,
  source TEXT,
  context TEXT,
  reflection_question TEXT,
  notes TEXT,
  -- The whole conversation, encrypted on the device, so text not JSON.
  conversation_data TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.journal_entries ADD COLUMN IF NOT EXISTS conversation_data TEXT;

CREATE INDEX IF NOT EXISTS idx_journal_entries_user_id ON public.journal_entries(user_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_created_at ON public.journal_entries(created_at DESC);

ALTER TABLE public.journal_entries ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- user_tradition_preferences (not used by the app yet; kept to match
-- supabase-setup.sql)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_tradition_preferences (
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  tradition TEXT NOT NULL,
  affinity_score FLOAT DEFAULT 0.5,
  PRIMARY KEY (user_id, tradition)
);

ALTER TABLE public.user_tradition_preferences ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Row level security: each person reaches only their own rows.
-- A policy is added only when the table has none of that name.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  wanted RECORD;
BEGIN
  FOR wanted IN
    SELECT * FROM (VALUES
      ('profiles', 'Users can view own profile', 'SELECT', 'auth.uid() = id', NULL),
      ('profiles', 'Users can update own profile', 'UPDATE', 'auth.uid() = id', NULL),
      ('profiles', 'Users can insert own profile', 'INSERT', NULL, 'auth.uid() = id'),
      ('journal_entries', 'Users can view own journal entries', 'SELECT', 'auth.uid() = user_id', NULL),
      ('journal_entries', 'Users can insert own journal entries', 'INSERT', NULL, 'auth.uid() = user_id'),
      ('journal_entries', 'Users can update own journal entries', 'UPDATE', 'auth.uid() = user_id', NULL),
      ('journal_entries', 'Users can delete own journal entries', 'DELETE', 'auth.uid() = user_id', NULL),
      ('user_tradition_preferences', 'Users can manage own preferences', 'ALL', 'auth.uid() = user_id', NULL)
    ) AS p(table_name, policy_name, command, using_clause, check_clause)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = wanted.table_name
        AND policyname = wanted.policy_name
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR %s %s %s',
        wanted.policy_name,
        wanted.table_name,
        wanted.command,
        CASE WHEN wanted.using_clause IS NULL THEN '' ELSE 'USING (' || wanted.using_clause || ')' END,
        CASE WHEN wanted.check_clause IS NULL THEN '' ELSE 'WITH CHECK (' || wanted.check_clause || ')' END
      );
    END IF;
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- A profile row for every new account. Added only when missing.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'handle_new_user'
  ) THEN
    EXECUTE $fn$
      CREATE FUNCTION public.handle_new_user()
      RETURNS TRIGGER AS $body$
      BEGIN
        INSERT INTO public.profiles (id, email, created_at)
        VALUES (NEW.id, NEW.email, NOW());
        RETURN NEW;
      END;
      $body$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
    $fn$;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'auth' AND c.relname = 'users' AND t.tgname = 'on_auth_user_created'
  ) THEN
    CREATE TRIGGER on_auth_user_created
      AFTER INSERT ON auth.users
      FOR EACH ROW
      EXECUTE FUNCTION public.handle_new_user();
  END IF;
END
$$;
