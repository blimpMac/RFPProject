import type { DatabaseClient } from '../routes/context.js';
export async function financeReviewTarget(db: DatabaseClient) {
  const settings = await db
    .from('system_settings')
    .select('value')
    .eq('key', 'workflow_targets')
    .maybeSingle();
  if (settings.error) throw settings.error;
  const targets =
    settings.data?.value &&
    typeof settings.data.value === 'object' &&
    !Array.isArray(settings.data.value)
      ? (settings.data.value as Record<string, unknown>)
      : {};
  const configuredTarget = Number(targets.financeReviewDays);
  return Number.isFinite(configuredTarget) && configuredTarget >= 0
    ? Math.min(30, Math.floor(configuredTarget))
    : 3;
}
