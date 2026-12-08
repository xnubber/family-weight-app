-- 遷移腳本 008：為家人成員新增生理性別（gender）與父母身高（father_height_cm / mother_height_cm）
-- 用於計算 WHO 0–19 歲兒童身高成長曲線百分位（P3/P15/P50/P85/P97）、Z-score 與遺傳目標身高區間
-- 具備冪等性（IF NOT EXISTS），請於 Supabase Dashboard -> SQL Editor 執行

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS gender TEXT;

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS father_height_cm NUMERIC(5, 1);

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS mother_height_cm NUMERIC(5, 1);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'members_gender_check' AND conrelid = 'public.members'::regclass
  ) THEN
    ALTER TABLE public.members
      ADD CONSTRAINT members_gender_check
      CHECK (gender IS NULL OR gender IN ('male', 'female'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'members_father_height_cm_check' AND conrelid = 'public.members'::regclass
  ) THEN
    ALTER TABLE public.members
      ADD CONSTRAINT members_father_height_cm_check
      CHECK (father_height_cm IS NULL OR (father_height_cm >= 100 AND father_height_cm <= 250));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'members_mother_height_cm_check' AND conrelid = 'public.members'::regclass
  ) THEN
    ALTER TABLE public.members
      ADD CONSTRAINT members_mother_height_cm_check
      CHECK (mother_height_cm IS NULL OR (mother_height_cm >= 100 AND mother_height_cm <= 250));
  END IF;
END $$;
