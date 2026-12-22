import { createClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL || 'https://placeholder.supabase.co';
const key =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'placeholder';
export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
// Supabase consumes the callback fragment during initialization, before the
// lazy-loaded password page mounts. Match this specific invite to its session.
function readInvitation() {
  if (
    typeof window === 'undefined' ||
    !/^\/(admin\/)?reset-password\/?$/.test(window.location.pathname)
  )
    return null;
  const hash = new URLSearchParams(window.location.hash.slice(1));
  if (hash.get('type') !== 'invite' || hash.has('error') || !hash.get('refresh_token')) return null;
  const token = hash.get('access_token');
  if (!token) return null;
  return supabase.auth
    .getSession()
    .then(({ data, error }) =>
      !error && data.session?.access_token === token && data.session.user.invited_at
        ? data.session.user.id
        : null,
    )
    .catch(() => null);
}
export const invitationUserId = readInvitation();

export const isConfigured = Boolean(
  import.meta.env.VITE_SUPABASE_URL &&
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY),
);
