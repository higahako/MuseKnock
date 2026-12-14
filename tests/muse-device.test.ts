import assert from 'node:assert/strict'
import test from 'node:test'
import { homelinkNodeId, museDeviceSchema } from '../src/muse-device.ts'

test('homelinkNodeId always satisfies the device schema', () => {
  // Durable Object ids start with hex: keep the historical suffix.
  assert.equal(homelinkNodeId('abc123def456'), 'homelink-abc123')
  // The Node port's context id is not hex; slicing it produced
  // 'homelink-person', rejected after mint on 2026-12-14.
  const nodeId = homelinkNodeId('personal-node')
  assert.match(nodeId, /^homelink-[0-9a-f]{6}$/)
  assert.equal(nodeId, homelinkNodeId('personal-node'))
  const device = museDeviceSchema.safeParse({
    nodeId, sdkToken: 'mgst_' + 'A'.repeat(43), refreshToken: 'device-refresh',
  })
  assert.equal(device.success, true)
})
