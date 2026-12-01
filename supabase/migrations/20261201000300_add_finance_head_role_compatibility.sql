begin;

-- Preserve the role value used by the existing RFP production database.
-- This is a compatibility enum value; no user is automatically assigned it.
alter type public.app_role add value if not exists 'finance_head';

commit;
