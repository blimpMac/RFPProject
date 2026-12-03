update public.system_settings
set value = jsonb_set(
  value,
  '{departments}',
  case
    when exists (
      select 1
      from jsonb_array_elements_text(coalesce(value->'departments', '[]'::jsonb)) as department(name)
      where lower(trim(department.name)) = 'executives'
    ) then coalesce(value->'departments', '[]'::jsonb)
    else coalesce(value->'departments', '[]'::jsonb) || '["Executives"]'::jsonb
  end,
  true
)
where key = 'submission_options'
  and jsonb_typeof(value) = 'object';
