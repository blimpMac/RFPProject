import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';

function createProxyFetch(proxyToken: string): typeof fetch {
  return async (input, init) => {
    const original = new Request(input, init);
    const upstream = new URL(original.url);
    const path = `${upstream.pathname}${upstream.search}`;
    if (
      !path.startsWith('/rest/v1/') &&
      !path.startsWith('/auth/v1/') &&
      !path.startsWith('/storage/v1/')
    ) {
      throw new Error('Unsupported Supabase API path.');
    }

    const headers = new Headers(original.headers);
    const incomingAuthorization = headers.get('authorization');
    headers.delete('authorization');
    headers.delete('apikey');
    headers.set('x-rfp-proxy-token', proxyToken);
    if (incomingAuthorization) {
      headers.set('x-rfp-incoming-authorization', incomingAuthorization);
    }

    // The server only sends bounded JSON/form requests through this proxy.
    // Buffering here avoids forwarding a consumed or locked request stream.
    const body = ['GET', 'HEAD'].includes(original.method)
      ? undefined
      : await original.arrayBuffer();
    const proxyUrl = new URL('/functions/v1/rfp-database-proxy', config().SUPABASE_URL);
    proxyUrl.searchParams.set('path', path);

    return fetch(proxyUrl, {
      method: original.method,
      headers,
      body,
      signal: original.signal,
      redirect: original.redirect,
    });
  };
}

export function adminClient() {
  const c = config();
  const proxyMode = Boolean(c.SUPABASE_PROXY_TOKEN);
  const key = proxyMode
    ? c.SUPABASE_PUBLISHABLE_KEY || c.SUPABASE_ANON_KEY!
    : c.SUPABASE_SECRET_KEY || c.SUPABASE_SERVICE_ROLE_KEY!;

  return createClient(c.SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: proxyMode ? { fetch: createProxyFetch(c.SUPABASE_PROXY_TOKEN!) } : undefined,
  });
}
