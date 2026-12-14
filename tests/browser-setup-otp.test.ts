import assert from 'node:assert/strict'
import test from 'node:test'
import { advanceWebLogin, beginWebLogin, type BrowserSetupSession } from '../src/browser-setup.ts'

test('otp_sent prefers one-time code even when password login is available', async () => {
  const calls: string[] = []
  const request = async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    calls.push(path)
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
    if (path === '/api/auth/native/restart')
      // Real upstream: the csrf cookie is a signed value distinct from the
      // body's csrf_token. Overwriting it with the body token (or dropping
      // it) makes send-otp fail with 403 csrfFailed (verified 2026-12-14).
      return Response.json({ csrf_token: 'csrf', flow_state: 'new' },
        { status: 201, headers: { 'Set-Cookie': 'hatch_native_auth_csrf=signed-cookie; Path=/' } })
    if (path === '/api/auth/native/start') {
      assert.match((init.headers as Record<string, string>).Cookie ?? '',
        /hatch_native_auth_csrf=signed-cookie/)
      return Response.json({ csrf_token: 'csrf-start', flow_state: 'started',
        password_encryption: { key_id: 1, public_key: 'A'.repeat(64) } }, { status: 201 })
    }
    if (path === '/api/auth/native/send-otp') {
      assert.match((init.headers as Record<string, string>).Cookie ?? '',
        /hatch_native_auth_csrf=signed-cookie/)
      return Response.json({ csrf_token: 'csrf-otp', registration_state: 'otp_sent',
        password_login_available: true },
        { status: 201, headers: { 'Set-Cookie': 'hatch_native_auth_csrf=signed-cookie-2; Path=/' } })
    }
    if (path === '/api/auth/native/confirm-otp') {
      assert.equal(body.otp_code, '123456')
      assert.equal((init.headers as Record<string, string>)['X-Hatch-CSRF-Token'], 'csrf-otp')
      assert.match((init.headers as Record<string, string>).Cookie ?? '',
        /hatch_native_auth_csrf=signed-cookie-2/)
      return Response.json({ auth_meta_session: { frl_access_token: 'frl' } })
    }
    if (path === '/hatch/login')
      return Response.json({ access_token: 'access', abra_user_id: 'user' })
    if (path === '/hatch/device_token/mint')
      return Response.json({ payload: { access_token: 'device-access', refresh_token: 'device-refresh' } })
    return new Response(null, { status: 404 })
  }
  const session: BrowserSetupSession = {
    expiresAt: Date.now() + 600_000, nodeId: 'homelink-123abc',
    waterfallId: 'waterfall', stage: 'contact',
  }
  await beginWebLogin(session, 'person@example.com', 'JP', request)
  assert.equal(session.stage, 'otp')
  assert.equal(session.passwordAvailable, true)
  const result = await advanceWebLogin(session, 'otp', '123456',
    'mgst_' + 'A'.repeat(43), request)
  assert.ok(result.device)
  assert.ok(calls.includes('/api/auth/native/confirm-otp'))
  assert.ok(!calls.includes('/api/auth/native/confirm-password'))
})

test('downstream failure after confirm-otp parks session in error stage', async () => {
  const request = async (url: string) => {
    const path = new URL(url).pathname
    if (path === '/api/auth/native/confirm-otp')
      return Response.json({ auth_meta_session: { frl_access_token: 'frl' } },
        { headers: { 'Set-Cookie': 'hatch_sess=sess; Path=/' } })
    if (path === '/hatch/login')
      return Response.json({ type: 'forbidden' }, { status: 403 })
    return new Response(null, { status: 404 })
  }
  const session: BrowserSetupSession = {
    expiresAt: Date.now() + 600_000, nodeId: 'homelink-123abc',
    waterfallId: 'waterfall', stage: 'otp', csrf: 'csrf-otp',
    cookies: { hatch_native_auth_csrf: 'signed' },
  }
  await assert.rejects(
    advanceWebLogin(session, 'otp', '123456', 'mgst_' + 'A'.repeat(43), request))
  assert.equal(session.stage, 'error')
})
