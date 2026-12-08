-- 遷移腳本 009：後端查詢效能覆蓋索引與原子批次成員排序 RPC
-- 具備完整冪等性（IF NOT EXISTS / CREATE OR REPLACE），請於 Supabase Dashboard -> SQL Editor 執行
-- 若尚未執行此腳本，後端會自動偵測並向下相容原逐筆更新流程

-- 1. 成員排序覆蓋索引（加速依 sort_order, created_at 載入家庭成員）
CREATE INDEX IF NOT EXISTS idx_members_family_sort_created
  ON public.members (family_code, sort_order, created_at);

-- 2. 身高最新紀錄覆蓋索引（加速 syncMemberLatestHeight 的 ORDER BY recorded_at DESC, created_at DESC LIMIT 1）
CREATE INDEX IF NOT EXISTS idx_height_records_member_recorded_created
  ON public.height_records (family_code, member_id, recorded_at DESC, created_at DESC);

-- 3. 原子批次更新家庭成員排序 RPC（單一交易避免 N+1 查詢與部分更新不一致）
CREATE OR REPLACE FUNCTION public.reorder_family_members(
  p_family_code TEXT,
  p_member_ids UUID[]
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated INTEGER := 0;
BEGIN
  IF p_family_code IS NULL OR p_member_ids IS NULL OR array_length(p_member_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  UPDATE public.members AS m
  SET sort_order = (ord.idx - 1)::INTEGER
  FROM unnest(p_member_ids) WITH ORDINALITY AS ord(member_id, idx)
  WHERE m.id = ord.member_id
    AND m.family_code = p_family_code;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.reorder_family_members(TEXT, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_family_members(TEXT, UUID[]) TO service_role;
