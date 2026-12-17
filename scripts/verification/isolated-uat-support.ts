import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient, type Session } from '@supabase/supabase-js';
import { GET as dispatch } from '../../api/index.js';

export const outputDir = 'artifacts/isolated-uat';

function localUrl(value: string | undefined, label: string) {
  assert.ok(value, label + ' is required');
  const url = new URL(value);
  assert.equal(url.protocol, 'http:', label + ' must use local HTTP');
  assert.equal(url.hostname, '127.0.0.1', label + ' must use loopback');
  assert.equal(url.username + url.password, '', label + ' must not contain credentials');
  return url.origin;
}

assert.equal(process.env.UAT_ISOLATED, '1', 'Explicit isolated UAT opt-in is required');
assert.notEqual(process.env.VERCEL_ENV, 'production');
assert.ok(!process.env.SUPABASE_PROXY_TOKEN, 'Production proxy access is prohibited');
export const site = localUrl(process.env.SITE_URL, 'SITE_URL');
const supabaseUrl = localUrl(process.env.SUPABASE_URL, 'SUPABASE_URL');
const mailpit = localUrl(process.env.MAILPIT_URL, 'MAILPIT_URL');
assert.equal(process.env.SMTP_HOST, '127.0.0.1');
assert.equal(process.env.SMTP_SECURE, 'false');
assert.match(process.env.SMTP_FROM_EMAIL || '', /^[^@]+@rfp\.test$/u);
assert.ok(process.env.SUPABASE_SECRET_KEY);
assert.ok(process.env.SUPABASE_PUBLISHABLE_KEY);
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
export const db = createClient(supabaseUrl, process.env.SUPABASE_SECRET_KEY, {
  auth: authOptions,
});

export const publicClient = () => createClient(supabaseUrl, publicKey, { auth: authOptions });

export async function api<T>(
  path: string,
  options: { method?: 'PATCH'; body?: unknown; session?: Session; status?: number } = {},
): Promise<T> {
  const incoming = new URL('/api/' + path, site);
  const target = new URL('/api/index' + incoming.search, site);
  target.searchParams.set('path', incoming.pathname.slice(5));
  const headers = new Headers({ 'content-type': 'application/json', origin: site });
  if (options.session) headers.set('authorization', 'Bearer ' + options.session.access_token);
  const response = await dispatch(
    new Request(target, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
  );
  const result = (await response.json()) as T & { error?: string };
  assert.equal(
    response.status,
    options.status || 200,
    path.split('/').slice(0, 2).join('/') + ': ' + (result.error || response.statusText),
  );
  return result;
}

export async function createPersona(label: string, name: string, role?: string) {
  const email = label + '@rfp.test';
  const password = crypto.randomUUID() + 'Aa1!';
  const created = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: name },
  });
  if (created.error) throw created.error;
  const id = created.data.user.id;
  const profile = await db.from('profiles').upsert({
    id,
    email,
    full_name: name,
    department: 'UAT Verification',
    active: true,
  });
  if (profile.error) throw profile.error;
  if (role) {
    const result =
      role === 'it_administrator'
        ? await db.from('it_administrators').upsert({ user_id: id, active: true })
        : await db.from('user_roles').upsert({ user_id: id, role });
    if (result.error) throw result.error;
  }
  const client = publicClient();
  const login = await client.auth.signInWithPassword({ email, password });
  if (login.error || !login.data.session) throw new Error('Dummy account sign-in failed: ' + label);
  return { id, email, name, password, client, session: login.data.session };
}

export type Persona = Awaited<ReturnType<typeof createPersona>>;

type MailSummary = {
  ID: string;
  Subject: string;
  To: Array<{ Address: string }>;
};
type Mail = MailSummary & { HTML: string; Text?: string };

async function mailbox<T>(path: string): Promise<T> {
  const response = await fetch(mailpit + path, { signal: AbortSignal.timeout(10000) });
  assert.ok(response.ok, 'Mailpit request failed: ' + response.status);
  return (await response.json()) as T;
}

export async function receiveMail(recipient: string, subject: (value: string) => boolean) {
  assert.match(recipient, /^[^@]+@rfp\.test$/u);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = await mailbox<{ messages: MailSummary[] }>('/api/v1/messages?limit=100');
    const summary = (result.messages || []).find(
      (message) =>
        message.To.some((address) => address.Address.toLowerCase() === recipient) &&
        subject(message.Subject),
    );
    if (summary) {
      const message = await mailbox<Mail>('/api/v1/message/' + encodeURIComponent(summary.ID));
      assert.ok(message.HTML || message.Text, 'Captured message has no readable body');
      return message;
    }
    await delay(250);
  }
  throw new Error('No matching SMTP message was captured for ' + recipient);
}

export async function saveMail(message: Mail, name: string) {
  assert.match(name, /^[a-z0-9-]+$/u);
  await mkdir(outputDir, { recursive: true });
  const raw = await fetch(mailpit + '/api/v1/message/' + encodeURIComponent(message.ID) + '/raw', {
    signal: AbortSignal.timeout(10000),
  });
  assert.ok(raw.ok, 'Could not retrieve the original captured email');
  await writeFile(outputDir + '/' + name + '.eml', Buffer.from(await raw.arrayBuffer()));
  if (message.HTML) await writeFile(outputDir + '/' + name + '.html', message.HTML);
}

export async function expectRealtime(
  persona: Persona,
  conversationId: string,
  event: 'INSERT' | 'UPDATE',
  messageId: string,
  action: () => Promise<unknown>,
) {
  await persona.client.realtime.setAuth(persona.session.access_token);
  let resolveEvent: (value: Record<string, unknown>) => void = () => {};
  const observed = new Promise<Record<string, unknown>>((resolve) => {
    resolveEvent = resolve;
  });
  const channel = persona.client
    .channel('uat:' + crypto.randomUUID(), {
      config: { postgres_changes_options: { wait: true } },
    })
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'chat_messages',
        filter: 'conversation_id=eq.' + conversationId,
      },
      (payload) => {
        if (payload.eventType === event && 'id' in payload.new && payload.new.id === messageId) {
          resolveEvent(payload.new);
        }
      },
    );
  channel.on('system', {}, ({ extension, status, message }) => {
    console.log('Realtime', event, extension, status, message);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Realtime subscription timed out')), 22000);
      channel.subscribe((status, error) => {
        if (status === 'SUBSCRIBED') resolve();
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')
          reject(error || new Error(status));
      });
    });
    clearTimeout(timer);
    console.log('Realtime subscribed for', event);
    await action();
    return await Promise.race([
      observed,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Realtime message event timed out')), 15000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await persona.client.removeChannel(channel);
  }
}
