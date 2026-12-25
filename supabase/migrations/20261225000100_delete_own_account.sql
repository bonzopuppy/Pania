-- "Delete my own account" (PAN-69, Stage 2).
--
-- Before this, the app could delete a person's journal entries and remembered
-- note, but not their profile row (name and email: there is no DELETE rule on
-- profiles) and not their sign-in. "Delete account" left those behind.
--
-- This adds one action a signed-in person can run on themselves. It removes
-- their sign-in, and the database then removes everything that hangs off it:
-- profile, journal entries, remembered note, key marker, tradition
-- preferences, sessions. All of those already say "delete me when the account
-- is deleted" (ON DELETE CASCADE).
--
-- It takes no argument. The only account it can ever touch is the caller's
-- own, taken from their verified sign-in (auth.uid()), so nobody can pass in
-- someone else's id. People who are not signed in cannot run it at all.
--
-- SECURITY DEFINER because an ordinary signed-in person has no right to
-- delete from auth.users directly; the function does that one thing for them.
-- The search path is emptied so it cannot be tricked into using another
-- object with the same name.
--
-- Safe to run twice. Nothing existing is changed or removed by installing it.

CREATE OR REPLACE FUNCTION public.delete_own_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := auth.uid();
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
  END IF;

  DELETE FROM auth.users WHERE id = caller;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;

-- New functions are open to everyone by default here. Close it, then open it
-- to signed-in people only.
REVOKE ALL ON FUNCTION public.delete_own_account() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_own_account() TO authenticated;
