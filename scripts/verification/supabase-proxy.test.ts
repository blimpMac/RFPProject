import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createUpstreamHeaders,
  isAllowedProxyMethod,
  isProxyTokenValid,
  resolveServiceCredentials,
  resolveUpstreamUrl,
  sanitizeResponseHeaders,
} from '../../supabase/functions/rfp-database-proxy/proxy.ts';

const supabaseUrl = 'https://rfp-example.supabase.co';

test('new Supabase secret keys are sent as apikey without a Bearer secret', () => {
  const credentials = resolveServiceCredentials(
    JSON.stringify({ default: 'sb_secret_test_key' }),
    'legacy-service-role-test',
  );
  assert.equal(credentials.apiKey, 'sb_secret_test_key');
  assert.equal(credentials.legacyBearerKey, '');

  const headers = createUpstreamHeaders(
    new Headers({ authorization: 'Bearer caller-token' }),
    credentials,
  );
  assert.equal(headers.get('apikey'), 'sb_secret_test_key');
  assert.equal(headers.get('authorization'), null);
});

test('legacy service-role credentials retain their Bearer compatibility', () => {
  const credentials = resolveServiceCredentials(undefined, 'legacy-service-role-test');
  const headers = createUpstreamHeaders(new Headers(), credentials);

  assert.equal(credentials.apiKey, 'legacy-service-role-test');
  assert.equal(headers.get('apikey'), 'legacy-service-role-test');
  assert.equal(headers.get('authorization'), 'Bearer legacy-service-role-test');
});

test('missing or malformed server credentials fail closed', () => {
  assert.deepEqual(resolveServiceCredentials(undefined, undefined), {
    apiKey: '',
    legacyBearerKey: '',
  });
  assert.deepEqual(resolveServiceCredentials('{not-json', undefined), {
    apiKey: '',
    legacyBearerKey: '',
  });
});

test('proxy tokens are required and compared across all bytes', () => {
  assert.equal(isProxyTokenValid('a-long-test-token', 'a-long-test-token'), true);
  assert.equal(isProxyTokenValid('a-long-test-token', 'a-long-test-tokeN'), false);
  assert.equal(isProxyTokenValid('a-long-test-token', null), false);
  assert.equal(isProxyTokenValid('', 'a-long-test-token'), false);
});

test('only the intended Supabase API paths are allowed', () => {
  for (const path of [
    '/rest/v1/rfp_requests?select=id',
    '/rest/v1/rpc/next_rfp_number',
    '/storage/v1/object/sign/rfp-attachments/example.pdf',
    '/auth/v1/user',
    '/auth/v1/invite',
    '/auth/v1/admin/users',
    '/auth/v1/admin/generate_link',
  ]) {
    assert.ok(resolveUpstreamUrl(path, supabaseUrl), path);
  }

  for (const path of [
    'https://attacker.example/rest/v1/rfp_requests',
    '//attacker.example/rest/v1/rfp_requests',
    '/auth/v1/token?grant_type=password',
    '/admin/users',
    '/rest/v1/../auth/v1/admin/users',
    '/rest/v1\\..\\auth\\v1\\admin\\users',
    '/rest/v1/%00rfp_requests',
    '/rest/v1/rfp_requests#fragment',
  ]) {
    assert.equal(resolveUpstreamUrl(path, supabaseUrl), null, path);
  }
});

test('upstream URLs cannot change the configured Supabase origin', () => {
  assert.equal(
    resolveUpstreamUrl('/rest/v1/rfp_requests', 'http://attacker.example'),
    null,
  );
  assert.equal(
    resolveUpstreamUrl('/rest/v1/rfp_requests', 'https://user:pass@rfp-example.supabase.co'),
    null,
  );
});

test('caller credentials and hop-by-hop headers are stripped before forwarding', () => {
  const credentials = resolveServiceCredentials(
    JSON.stringify({ default: 'sb_secret_test_key' }),
    undefined,
  );
  const incoming = new Headers({
    authorization: 'Bearer attacker-token',
    apikey: 'public-client-key',
    'x-rfp-proxy-token': 'proxy-token',
    'x-rfp-incoming-authorization': 'Bearer user-jwt',
    connection: 'keep-alive, x-hop-test',
    'x-hop-test': 'must-not-forward',
    cookie: 'session=must-not-forward',
  });

  const headers = createUpstreamHeaders(incoming, credentials);
  assert.equal(headers.get('apikey'), 'sb_secret_test_key');
  assert.equal(headers.get('authorization'), null);
  assert.equal(headers.get('x-rfp-proxy-token'), null);
  assert.equal(headers.get('x-rfp-incoming-authorization'), null);
  assert.equal(headers.get('x-hop-test'), null);
  assert.equal(headers.get('cookie'), null);
});

test('only the Auth current-user endpoint receives the caller JWT', () => {
  const credentials = resolveServiceCredentials(
    JSON.stringify({ default: 'sb_secret_test_key' }),
    undefined,
  );
  const headers = createUpstreamHeaders(
    new Headers({ 'x-rfp-incoming-authorization': 'Bearer user-jwt' }),
    credentials,
    'Bearer user-jwt',
  );

  assert.equal(headers.get('authorization'), 'Bearer user-jwt');
  assert.equal(headers.get('apikey'), 'sb_secret_test_key');
});

test('proxy method allowlist excludes unsupported methods', () => {
  for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal(isAllowedProxyMethod(method), true);
  }
  for (const method of ['OPTIONS', 'TRACE', 'CONNECT']) {
    assert.equal(isAllowedProxyMethod(method), false);
  }
});

test('proxy response removes stale transport and compression headers', () => {
  const headers = sanitizeResponseHeaders(
    new Headers({
      'content-length': '10',
      'content-encoding': 'gzip',
      'transfer-encoding': 'chunked',
      'x-request-id': 'test-id',
    }),
  );
  assert.equal(headers.get('content-length'), null);
  assert.equal(headers.get('content-encoding'), null);
  assert.equal(headers.get('transfer-encoding'), null);
  assert.equal(headers.get('x-request-id'), 'test-id');
});

test('the Edge Function reads proxy credentials from managed secrets, not source literals', () => {
  const source = readFileSync('supabase/functions/rfp-database-proxy/index.ts', 'utf8');
  assert.match(source, /Deno\.env\.get\('RFP_DATABASE_PROXY_TOKEN'\)/);
  assert.match(source, /Deno\.env\.get\('RFP_DATABASE_PROXY_TOKEN_PREVIOUS'\)/);
  assert.match(source, /Deno\.env\.get\('SUPABASE_SECRET_KEYS'\)/);
  assert.equal(source.includes('const PROXY_TOKEN ='), false);
  assert.doesNotMatch(source, /sb_secret_[A-Za-z0-9_-]+/u);
});
