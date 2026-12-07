-- AirLogic: Role-based access setup
-- Run each step in Supabase SQL Editor (Dashboard → SQL Editor)

-- ============================================================
-- STEP 1: profiles table
-- ============================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'tech' CHECK (role IN ('tech', 'senior_tech', 'manager')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "profiles: users read own"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "profiles: users update own"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id);

-- ============================================================
-- STEP 2: Auto-create profile when a new user signs up
-- ============================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'role', 'tech')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- STEP 3: Add workflow columns to service_visits
-- ============================================================
ALTER TABLE public.service_visits
  ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS review_notes TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

-- ============================================================
-- STEP 4: Add work notes columns to service_jobs
-- ============================================================
ALTER TABLE public.service_jobs
  ADD COLUMN IF NOT EXISTS work_done TEXT,
  ADD COLUMN IF NOT EXISTS recommendations TEXT;

-- ============================================================
-- STEP 5: Create test users
-- Go to: Supabase Dashboard → Authentication → Users → Add user
-- Create these 3 users (then run STEP 6):
--
--   Email: tech@airlogic.ph       Password: Tech@1234!
--   Email: senior@airlogic.ph     Password: Senior@1234!
--   Email: manager@airlogic.ph    Password: Manager@1234!
-- ============================================================

-- ============================================================
-- STEP 6: Set roles and display names for test users
-- Run AFTER creating the users above
-- ============================================================
INSERT INTO public.profiles (id, full_name, role)
SELECT id, 'Juan Cruz', 'tech'
FROM auth.users WHERE email = 'tech@airlogic.ph'
ON CONFLICT (id) DO UPDATE SET full_name = 'Juan Cruz', role = 'tech';

INSERT INTO public.profiles (id, full_name, role)
SELECT id, 'Maria Reyes', 'senior_tech'
FROM auth.users WHERE email = 'senior@airlogic.ph'
ON CONFLICT (id) DO UPDATE SET full_name = 'Maria Reyes', role = 'senior_tech';

INSERT INTO public.profiles (id, full_name, role)
SELECT id, 'Roberto Santos', 'manager'
FROM auth.users WHERE email = 'manager@airlogic.ph'
ON CONFLICT (id) DO UPDATE SET full_name = 'Roberto Santos', role = 'manager';
