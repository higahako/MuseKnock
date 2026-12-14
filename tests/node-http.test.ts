import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  forwardedOrigin, maxBodyBytes, readBodyWithLimit, responseHeaders, trustProxyEnabled,
} from '../src/node-http.ts'

test('forwarded headers are honoured only with TRUST_PROXY opt-in', () => {
  const headers = {
    'x-forwarded-proto': 'https',
    'x-forwarded-host': 'museknock.example.com',
  }
  assert.equal(trustProxyEnabled({}), false)
  assert.equal(trustProxyEnabled({ TRUST_PROXY: '0' }), false)
  assert.equal(trustProxyEnabled({ TRUST_PROXY: '1' }), true)
  assert.equal(trustProxyEnabled({ TRUST_PROXY: 'true' }), true)
  // Default: a direct client cannot spoof the public origin.
  assert.equal(forwardedOrigin(headers, false), null)
  assert.equal(forwardedOrigin(headers, true), 'https://museknock.example.com')
  // First value wins when a proxy chain appends its own.
  assert.equal(
    forwardedOrigin(
      { 'x-forwarded-proto': 'https, http', 'x-forwarded-host': 'a.example.com, b.example.com' },
      true),
    'https://a.example.com')
  // Malformed proto/host are rejected even when trusted.
  assert.equal(forwardedOrigin({ 'x-forwarded-proto': 'javascript', 'x-forwarded-host': 'x' }, true), null)
  assert.equal(forwardedOrigin({ 'x-forwarded-proto': 'https', 'x-forwarded-host': 'x/evil' }, true), null)
  assert.equal(forwardedOrigin({ 'x-forwarded-proto': 'https', 'x-forwarded-host': 'user@x' }, true), null)
  assert.equal(forwardedOrigin({}, true), null)
})

test('request body reading enforces a hard cap', async () => {
  async function* chunks(...parts: string[]) {
    for (const part of parts) yield Buffer.from(part)
  }
  assert.equal((await readBodyWithLimit(chunks('hello', ' world'), 11))?.toString(), 'hello world')
  assert.equal(await readBodyWithLimit(chunks('hello', ' world!'), 11), null)
  assert.equal((await readBodyWithLimit(chunks(), 11))?.length, 0)
  assert.equal(maxBodyBytes({}), 1024 * 1024)
  assert.equal(maxBodyBytes({ MUSEKNOCK_MAX_BODY_BYTES: '2048' }), 2048)
  assert.equal(maxBodyBytes({ MUSEKNOCK_MAX_BODY_BYTES: 'nope' }), 1024 * 1024)
})

test('multiple Set-Cookie headers are preserved separately', () => {
  const headers = new Headers()
  headers.append('set-cookie', 'a=1; Path=/; HttpOnly')
  headers.append('set-cookie', 'b=2; Path=/; Secure')
  headers.set('content-type', 'text/html')
  const out = responseHeaders(headers)
  assert.deepEqual(out['set-cookie'], ['a=1; Path=/; HttpOnly', 'b=2; Path=/; Secure'])
  assert.equal(out['content-type'], 'text/html')
})
