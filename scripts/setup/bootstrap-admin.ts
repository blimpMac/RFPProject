import process from 'node:process';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();

if (!url || !key || !email) {
  throw new Error(
    'SUPABASE_URL, SUPABASE_SECRET_KEY, and ADMIN_BOOTSTRAP_EMAIL are required.',
  );
}
if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/u.test(email)) {
  throw new Error('ADMIN_BOOTSTRAP_EMAIL must be a valid email address.');
}

const db = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const listed = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
if (listed.error) throw listed.error;

let user = listed.data.users.find((entry) => entry.email?.toLowerCase() === email);
const isNewUser = !user;
if (!user) {
  const invited = await db.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${process.env.SITE_URL || process.env.VITE_SITE_URL}/reset-password`,
  });
  if (invited.error || !invited.data.user) {
    throw invited.error || new Error('Unable to invite the first super administrator.');
  }
  user = invited.data.user;
}

const roles = await db.from('user_roles').select('role').eq('user_id', user.id);
if (roles.error) throw roles.error;

if (roles.data.some((entry) => entry.role !== 'super_administrator')) {
  throw new Error(
    'This account already has staff roles. ' +
      'Use a dedicated account and review its access before granting Super Administrator.',
  );
}
if (
  !isNewUser &&
  roles.data.length === 0 &&
  process.env.ADMIN_BOOTSTRAP_ALLOW_EXISTING !== '1'
) {
  throw new Error(
    'Account already exists. Set ADMIN_BOOTSTRAP_ALLOW_EXISTING=1 ' +
      'only after independently verifying account ownership.',
  );
}

const currentSuperAdmins = await db
  .from('user_roles')
  .select('user_id')
  .eq('role', 'super_administrator');
if (currentSuperAdmins.error) throw currentSuperAdmins.error;
if (currentSuperAdmins.data.some((entry) => entry.user_id !== user.id)) {
  throw new Error(
    'A Super Administrator already exists. Refusing to create a second privileged identity.',
  );
}

const profile = await db.from('profiles').upsert(
  {
    id: user.id,
    email,
    full_name: user.user_metadata?.full_name || 'Super Administrator',
    active: true,
    protected_account: true,
  },
  { onConflict: 'id' },
);
if (profile.error) throw profile.error;

const grant = await db
  .from('user_roles')
  .upsert({ user_id: user.id, role: 'super_administrator' }, { onConflict: 'user_id,role' });
if (grant.error) throw grant.error;

console.log('Super Administrator provisioned for:', email);
console.log('Use the invitation to set a unique password and enable MFA.');
