export function shouldReloadStaffForAuthEvent(
  event: string,
  nextUserId: string | null,
  loadedUserId: string | null,
) {
  if (!nextUserId) return true;
  if (loadedUserId !== nextUserId) return true;
  return event !== 'TOKEN_REFRESHED' && event !== 'SIGNED_IN';
}
