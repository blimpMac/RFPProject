alter table public.password_recovery_delivery_logs
  drop constraint if exists password_recovery_delivery_logs_status_check;

alter table public.password_recovery_delivery_logs
  add constraint password_recovery_delivery_logs_status_check
  check (status in ('generated', 'sent', 'partial', 'smtp_accepted', 'failed'));
