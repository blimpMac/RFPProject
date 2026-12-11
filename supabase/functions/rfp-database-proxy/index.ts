import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

import {
  createUpstreamHeaders,
  isAllowedProxyMethod,
  isProxyTokenValid,
  resolveServiceCredentials,
  resolveUpstreamUrl,
  sanitizeResponseHeaders,
} from './proxy.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const PROXY_TOKENS = [
  Deno.env.get('RFP_DATABASE_PROXY_TOKEN') || '',
  Deno.env.get('RFP_DATABASE_PROXY_TOKEN_PREVIOUS') || '',
].filter(Boolean);
const SERVICE_CREDENTIALS = resolveServiceCredentials(
  Deno.env.get('SUPABASE_SECRET_KEYS'),
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
);

function jsonError(message: string, status: number): Response {
  return Response.json({ ok: false, error: message }, { status });
}

Deno.serve(async (request: Request) => {
  const suppliedToken = request.headers.get('x-rfp-proxy-token');
  if (!PROXY_TOKENS.some((token) => isProxyTokenValid(token, suppliedToken))) {
    return new Response('Not found', { status: 404 });
  }

  if (!SUPABASE_URL || !SERVICE_CREDENTIALS.apiKey) {
    return jsonError('The database proxy is not configured.', 503);
  }

  if (!isAllowedProxyMethod(request.method)) {
    return jsonError('Unsupported HTTP method.', 405);
  }

  const incoming = new URL(request.url);
  const path = incoming.searchParams.get('path') || '';
  const upstreamUrl = resolveUpstreamUrl(path, SUPABASE_URL);
  if (!upstreamUrl) {
    return jsonError('Unsupported upstream path.', 400);
  }

  // Only the Auth current-user endpoint may receive the caller's JWT.
  // All other operations use the server-side secret key.
  const incomingAuthorization = request.headers.get('x-rfp-incoming-authorization');
  const forwardedUserAuthorization =
    upstreamUrl.pathname === '/auth/v1/user' ? incomingAuthorization : null;
  const headers = createUpstreamHeaders(
    request.headers,
    SERVICE_CREDENTIALS,
    forwardedUserAuthorization,
  );

  try {
    const body = ['GET', 'HEAD'].includes(request.method)
      ? undefined
      : await request.arrayBuffer();
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body,
      redirect: 'manual',
      signal: request.signal,
    });

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: sanitizeResponseHeaders(upstream.headers),
    });
  } catch (error) {
    console.error(
      'RFP database proxy upstream request failed',
      error instanceof Error ? error.name : 'unknown',
    );
    return jsonError('The database service is temporarily unavailable.', 502);
  }
});
