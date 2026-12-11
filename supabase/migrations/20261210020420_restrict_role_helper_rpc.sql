revoke all on function public.has_role(public.app_role) from public, anon;
revoke all on function public.is_staff() from public, anon;
grant execute on function public.has_role(public.app_role) to authenticated, service_role;
grant execute on function public.is_staff() to authenticated, service_role;
