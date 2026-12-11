export type ServiceCredentials = {
  apiKey: string;
  legacyBearerKey: string;
};

const HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'proxy-connection',
];

export function resolveServiceCredentials(
  secretKeysJson?: string | null,
  legacyServiceRoleKey?: string | null,
): ServiceCredentials {
  let secretKey = '';

  if (secretKeysJson) {
    try {
      const parsed = JSON.parse(secretKeysJson) as { default?: unknown };
      if (typeof parsed.default === 'string') secretKey = parsed.default.trim();
    } catch {
      // A malformed new-key map must not prevent a configured legacy fallback.
    }
  }

  const legacyKey = (legacyServiceRoleKey || '').trim();
  if (secretKey) return { apiKey: secretKey, legacyBearerKey: '' };
  return { apiKey: legacyKey, legacyBearerKey: legacyKey };
}

export function isProxyTokenValid(expected: string, supplied: string | null): boolean {
  if (!expected || !supplied) return false;

  const encoder = new TextEncoder();
  const expectedBytes = encoder.encode(expected);
  const suppliedBytes = encoder.encode(supplied);
  if (expectedBytes.length !== suppliedBytes.length) return false;

  let difference = 0;
  for (let index = 0; index < expectedBytes.length; index += 1) {
    difference |= expectedBytes[index] ^ suppliedBytes[index];
  }
  return difference === 0;
}

function containsControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function resolveUpstreamUrl(path: string, supabaseUrl: string): URL | null {
  if (
    !path ||
    path.length > 8192 ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('\\') ||
    containsControlCharacters(path)
  ) {
    return null;
  }

  const rawPathname = path.split('?', 1)[0];
  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  if (
    containsControlCharacters(decodedPathname) ||
    decodedPathname.includes('\\') ||
    decodedPathname.split('/').some((segment) => segment === '.' || segment === '..')
  ) {
    return null;
  }

  let base: URL;
  let target: URL;
  try {
    base = new URL(supabaseUrl);
    const localHttp =
      base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname);
    if (
      (base.protocol !== 'https:' && !localHttp) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    ) {
      return null;
    }
    target = new URL(path, base.origin);
  } catch {
    return null;
  }

  if (target.origin !== base.origin || target.hash) return null;

  const pathname = target.pathname;
  const allowed =
    pathname.startsWith('/rest/v1/') ||
    pathname.startsWith('/storage/v1/') ||
    pathname === '/auth/v1/user' ||
    pathname === '/auth/v1/invite' ||
    pathname.startsWith('/auth/v1/admin/');

  return allowed ? target : null;
}

export function isAllowedProxyMethod(method: string): boolean {
  return ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
}

function isBearerAuthorization(value: string | null): value is string {
  return Boolean(value && /^Bearer\s+\S+$/iu.test(value.trim()));
}

function deleteHopByHopHeaders(headers: Headers): void {
  const connectionTokens = (headers.get('connection') || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  for (const name of [...HOP_BY_HOP_HEADERS, ...connectionTokens]) headers.delete(name);
}

export function createUpstreamHeaders(
  incoming: Headers,
  credentials: ServiceCredentials,
  forwardedUserAuthorization?: string | null,
): Headers {
  const headers = new Headers(incoming);
  deleteHopByHopHeaders(headers);

  for (const name of [
    'host',
    'content-length',
    'cookie',
    'apikey',
    'authorization',
    'x-rfp-proxy-token',
    'x-rfp-incoming-authorization',
  ]) {
    headers.delete(name);
  }

  headers.set('apikey', credentials.apiKey);
  const userAuthorization = forwardedUserAuthorization || null;
  if (isBearerAuthorization(userAuthorization)) {
    headers.set('authorization', userAuthorization);
  } else if (credentials.legacyBearerKey) {
    headers.set('authorization', 'Bearer ' + credentials.legacyBearerKey);
  }

  return headers;
}

export function sanitizeResponseHeaders(incoming: Headers): Headers {
  const headers = new Headers(incoming);
  deleteHopByHopHeaders(headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  return headers;
}
