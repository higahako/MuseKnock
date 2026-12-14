import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { accountLabels, nodeIdFor, sdkTokenFor } from '../src/accounts.ts'
import { Inbox } from '../src/inbox.ts'
import { NodeStorage } from '../src/node-storage.ts'
import { DeliveryQueue } from '../src/store.ts'

test('account config: labels, tokens, node ids, no fixed limit', () => {
  const env = { MUSE_ACCOUNTS: 'snow,sora,shot,muse,sage,extra6,extra7' }
  assert.deepEqual(accountLabels(env),
    ['snow', 'sora', 'shot', 'muse', 'sage', 'extra6', 'extra7'])
  assert.deepEqual(accountLabels({}), ['default'])
  assert.equal(sdkTokenFor({ MUSE_SDK_TOKEN: 'a' }, 'snow', 'snow'), 'a')
  assert.equal(sdkTokenFor({ MUSE_SDK_TOKEN_SORA: 'b' }, 'sora', 'snow'), 'b')
  // Primary keeps the historical node id; others are distinct and valid.
  assert.equal(nodeIdFor('personal-node', 'snow', 'snow'), 'homelink-5797fe')
  const ids = accountLabels(env).map(l => nodeIdFor('personal-node', l, 'snow'))
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^homelink-[0-9a-f]{6}$/)
})

test('same event fans out to multiple destinations in one DB', () => {
  const dir = mkdtempSync(join(tmpdir(), 'museknock-multi-'))
  const storage = new NodeStorage(join(dir, 'test.db'))
  const dest = (pairing: string) => JSON.stringify([pairing, null])
  const queues = ['aaa', 'bbb', 'ccc'].map(p => new DeliveryQueue(storage, dest(p)))
  queues.forEach((q, i) => q.registerSideChat('MuseKnock', 'session-' + i, 'vm-' + i))
  const event = { source: 'custom', key: 'same-key', type: 'test', text: 'hello' }
  const receipts = queues.map(q => q.enqueue(event))
  for (const r of receipts) {
    assert.ok('state' in r && r.state === 'queued' && !r.duplicate)
  }
  // Duplicate within one destination is still deduplicated.
  const dup = queues[0].enqueue(event)
  assert.ok('duplicate' in dup && dup.duplicate)
  // Each destination can claim independently (busy/rate are per destination).
  queues.forEach((q, i) => {
    const claim = q.claim(['vm-' + i])
    assert.ok(claim && claim.sessionId === 'session-' + i)
    assert.equal(q.finish(claim.id, claim.attempt, 'sent'), true)
    assert.equal(q.status(claim.id)?.state, 'sent')
  })
})

test('inbox exposes all configured accounts and guards unknown labels', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'museknock-inbox-'))
  const storage = new NodeStorage(join(dir, 'test.db'))
  const inbox = new Inbox(
    { storage, id: { toString: () => 'personal-node' } },
    {
      MUSE_ACCOUNTS: 'snow,sora,shot',
      CREDENTIAL_ENCRYPTION_KEY: '0'.repeat(64),
    } as any,
  )
  await inbox.ready
  const status = inbox.getSetupStatus()
  assert.deepEqual(status.accounts.map(a => a.label), ['snow', 'sora', 'shot'])
  assert.ok(status.accounts.every(a => !a.ready && !a.deviceConfigured))
  // Additional account without SDK token cannot start browser setup.
  const link = await inbox.createBrowserSetupLink(
    '9027c18e-98e8-41c4-956e-5d00fb967c83', 'sora')
  assert.equal(link.state, 'missing_sdk_token')
  // Unknown label is rejected, broadcast with no devices reports missing.
  assert.deepEqual(await inbox.enqueue(
    { source: 'custom', key: 'k', type: 'test', text: 'x' }, 'nope'),
    { missingDevice: true })
  const broadcast = await inbox.enqueue(
    { source: 'custom', key: 'k2', type: 'test', text: 'x' })
  assert.ok('missingDevice' in broadcast)
  assert.deepEqual(Object.keys(broadcast.accounts), ['snow', 'sora', 'shot'])
  // Pairing state per account.
  assert.equal(inbox.beginPairing(false, 'shot').state, 'awaiting_authorization')
  assert.equal(inbox.beginPairing(false, 'nope').state, 'unavailable')
})
