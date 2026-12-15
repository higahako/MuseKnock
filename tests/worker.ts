// Node test harness replacing the former Miniflare/Workers harness.
//
// The production runtime is Node (src/node-server.ts): a Hono app plus an
// Inbox backed by NodeStorage (node:sqlite). This harness runs exactly
// that stack on an ephemeral localhost port, with two test doubles:
//
// 1. Outbound fetch: production code calls the global fetch for the Muse
//    account API and polling sources. While a worker is running, global
//    fetch is patched so requests to the worker itself go to the real
//    server and everything else goes to the test's outbound handler.
// 2. Muse Link WebSocket: production connects with `ws` to
//    wss://hatch.metaaivm.com/v1/noise?vm_id=... . The harness points
//    MUSE_LINK_URL_OVERRIDE at its own server and, on upgrade, synthesizes
//    the equivalent outbound fetch Request for the test handler. A 101
//    response carrying a WebSocketPair end is bridged to the real socket;
//    any other status rejects the upgrade with that status.

import { AssertionError } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocketServer, type WebSocket as WsSocket } from 'ws'
import { app } from '../src/index.ts'
import { Inbox } from '../src/inbox.ts'
import { NodeStorage } from '../src/node-storage.ts'
import { readBodyWithLimit, responseHeaders } from '../src/node-http.ts'

const realFetch = globalThis.fetch
export { realFetch as fetch }

// --- Response / WebSocketPair shims (formerly imported from miniflare) ---

type ResponseInitWithSocket = ResponseInit & { webSocket?: PairSocket }

export class Response extends globalThis.Response {
  readonly webSocket?: PairSocket
  constructor(body?: BodyInit | null, init: ResponseInitWithSocket = {}) {
    const { webSocket, ...rest } = init
    // Node's Response rejects status 101; keep it as an own property.
    super(body, rest.status === 101 ? { ...rest, status: 200 } : rest)
    if (rest.status === 101) {
      Object.defineProperty(this, 'status', { value: 101 })
      Object.defineProperty(this, 'ok', { value: false })
    }
    this.webSocket = webSocket
  }
}

class PairSocket extends EventTarget {
  readyState = 1 // OPEN
  peer!: PairSocket
  // Called by the harness bridge when the production socket sends data.
  onBridgeSend: ((data: unknown) => void) | null = null
  onBridgeClose: ((code: number) => void) | null = null
  accept() {}
  send(data: unknown) {
    if (this.onBridgeSend) this.onBridgeSend(data)
    else this.peer.dispatchEvent(new MessageEvent('message', { data }))
  }
  close(code = 1000) {
    if (this.readyState >= 2) return
    this.readyState = 3
    // The bridge is attached to one end; closing either end closes it.
    this.onBridgeClose?.(code)
    this.peer.onBridgeClose?.(code)
    this.peer.readyState = 3
    this.peer.dispatchEvent(new Event('close'))
  }
  // Deliver a message arriving from the production socket to this end.
  deliver(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }
}

export class WebSocketPair {
  0: PairSocket
  1: PairSocket
  constructor() {
    this[0] = new PairSocket()
    this[1] = new PairSocket()
    this[0].peer = this[1]
    this[1].peer = this[0]
  }
}

// --- Outbound fetch routing ---

export type OutboundHandler = (request: Request) => Response | Promise<Response>

type RunningWorker = {
  origin: string
  linkUrl: string
  outbound: OutboundHandler
  vmIdByToken: Map<string, string>
}

const running: RunningWorker[] = []
let fetchPatched = false
const savedLinkOverride = process.env.MUSE_LINK_URL_OVERRIDE

function patchFetch() {
  if (fetchPatched) return
  fetchPatched = true
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input as any, init)
    const url = new URL(request.url)
    if (running.some((w) => w.origin === url.origin) || url.hostname === '127.0.0.1') {
      return realFetch(request)
    }
    const worker = running[running.length - 1]
    if (!worker) return realFetch(request)
    const response = await worker.outbound(request)
    if (url.pathname === '/fetch_vms' && response.ok) {
      // Remember token -> vm_id so link upgrades can be presented to the
      // outbound handler with the vm_id query parameter production sets.
      try {
        const data = await response.clone().json() as {
          vm_list?: { vm_id: string; vm_auth_token: string }[]
        }
        for (const vm of data.vm_list ?? []) {
          worker.vmIdByToken.set(vm.vm_auth_token, vm.vm_id)
        }
      } catch { /* non-JSON lease response: nothing to learn */ }
    }
    return response
  }) as typeof fetch
}

function unpatchFetchIfIdle() {
  if (running.length || !fetchPatched) return
  fetchPatched = false
  globalThis.fetch = realFetch
  if (savedLinkOverride === undefined) delete process.env.MUSE_LINK_URL_OVERRIDE
  else process.env.MUSE_LINK_URL_OVERRIDE = savedLinkOverride
}

// --- Noise XX responder for side-chat lookups ---
// When the outbound handler answers a link upgrade with 200 or 404, the
// harness completes the Noise handshake as the VM side and replies to the
// /chat/subscribe request with that status, so sideChatExists() can be
// exercised without a real Muse VM. Mirrors src/link/noise.ts (initiator).

type Bytes = Uint8Array<ArrayBuffer>
const joinBytes = (a: Uint8Array, b: Uint8Array): Bytes => {
  const out = new Uint8Array(a.length + b.length)
  out.set(a); out.set(b, a.length)
  return out
}
const sha256 = async (bytes: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
async function x25519Pair() {
  const pair = await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits'])
  if (!('privateKey' in pair)) throw new Error('X25519 key generation failed')
  const pub = new Uint8Array(
    await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer)
  return { pair, pub }
}
async function exchange(privateKey: CryptoKey, remote: Bytes): Promise<Bytes> {
  const publicKey = await crypto.subtle.importKey('raw', remote, 'X25519', false, [])
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'X25519', public: publicKey }, privateKey, 256))
}
async function deriveKeys(salt: Bytes, secret: Bytes): Promise<[Bytes, Bytes]> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: new Uint8Array(0) }, key, 512))
  return [bits.subarray(0, 32), bits.subarray(32)]
}
async function aes(op: 'encrypt' | 'decrypt', keyBytes: Bytes, counter: number,
  data: Bytes, ad: Bytes): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, [op])
  const iv = new Uint8Array(12)
  new DataView(iv.buffer).setBigUint64(4, BigInt(counter))
  return new Uint8Array(await crypto.subtle[op](
    { name: 'AES-GCM', iv, additionalData: ad }, key, data))
}

async function answerSideChatLookup(ws: WsSocket, status: number) {
  const inbox: Bytes[] = []
  const waiters: ((bytes: Bytes) => void)[] = []
  ws.on('message', (data: Buffer) => {
    const bytes = new Uint8Array(data)
    const waiter = waiters.shift()
    if (waiter) waiter(bytes)
    else inbox.push(bytes)
  })
  const receive = () => inbox.length
    ? Promise.resolve(inbox.shift()!)
    : new Promise<Bytes>((resolve) => waiters.push(resolve))

  const message1 = await receive()
  const ephemeral = await x25519Pair()
  const staticKey = await x25519Pair()
  const protocol = new Uint8Array(32)
  protocol.set(new TextEncoder().encode('Noise_XX_25519_AESGCM_SHA256'))
  const prologueHash = await sha256(protocol)
  const afterMessage1 = await sha256(await sha256(joinBytes(prologueHash, message1)))
  let transcript = await sha256(joinBytes(afterMessage1, ephemeral.pub))
  const [afterEE, ee] = await deriveKeys(
    protocol, await exchange(ephemeral.pair.privateKey, message1))
  const encryptedStatic = await aes('encrypt', ee, 0, staticKey.pub, transcript)
  transcript = await sha256(joinBytes(transcript, encryptedStatic))
  const [afterES, es] = await deriveKeys(
    afterEE, await exchange(staticKey.pair.privateKey, message1))
  const payload = await aes('encrypt', es, 0, new Uint8Array(0), transcript)
  transcript = await sha256(joinBytes(transcript, payload))
  ws.send(joinBytes(joinBytes(ephemeral.pub, encryptedStatic), payload))

  const message3 = await receive()
  const encryptedLocal = message3.subarray(0, 48)
  const localStatic = await aes('decrypt', es, 1, encryptedLocal, transcript)
  transcript = await sha256(joinBytes(transcript, encryptedLocal))
  const [afterSE, se] = await deriveKeys(
    afterES, await exchange(ephemeral.pair.privateKey, localStatic))
  await aes('decrypt', se, 0, message3.subarray(48), transcript)
  const [initiatorOutbound, initiatorInbound] = await deriveKeys(
    afterSE, new Uint8Array(0))

  // Read the subscribe request (one fragment is enough for a lookup),
  // then reply with a response frame carrying the handler's status.
  await aes('decrypt', initiatorOutbound, 0, await receive(), new Uint8Array(0))
  const { BinaryWriter, WireType } = await import('@bufbuild/protobuf/wire')
  const response = new BinaryWriter().tag(1, WireType.Varint).uint64(status).finish()
  const frame = new BinaryWriter()
    .tag(1, WireType.Varint).uint64(1)
    .tag(3, WireType.LengthDelimited).bytes(response)
    .finish()
  // Server-to-client frames wrap in field 1 (client envelopes use 2).
  const envelope = new BinaryWriter()
    .tag(1, WireType.LengthDelimited).bytes(frame).finish()
  const { fragments } = await import('../src/link/wire.ts')
  for (const part of fragments(envelope)) {
    ws.send(await aes('encrypt', initiatorInbound, 0, part, new Uint8Array(0)))
  }
}

export async function startWorker(
  outbound: OutboundHandler = () => new Response(null, { status: 503 }),
  overrides: Record<string, string | undefined> = {},
  resourcePersistencePath?: string,
) {
  const ownDir = resourcePersistencePath
    ? null
    : mkdtempSync(join(tmpdir(), 'museknock-test-'))
  const dbPath = join(resourcePersistencePath ?? ownDir!, 'museknock.db')
  const env = Object.fromEntries(Object.entries({
    CREDENTIAL_ENCRYPTION_KEY: '12'.repeat(32),
    HOOK_TOKEN: 'HOOK_TOKEN-test',
    MUSE_NODE_ID: 'test-123abc',
    MUSE_SDK_TOKEN: 'mgst_' + 'A'.repeat(43),
    MUSE_REFRESH_TOKEN: 'test-initial-refresh',
    MCP_ADMIN_TOKEN: 'MCP_ADMIN_TOKEN-test',
    MCP_TOKEN: 'MCP_TOKEN-test',
    ...overrides,
  }).filter((binding): binding is [string, string] => binding[1] !== undefined))
  const storage = new NodeStorage(dbPath)
  const inbox = new Inbox(
    { storage, id: { toString: () => 'personal' } },
    env as any,
  )
  await inbox.ready
  const bindings = { ...env, INBOX: inbox }

  const worker: RunningWorker = {
    origin: '',
    linkUrl: '',
    outbound,
    vmIdByToken: new Map(),
  }

  const server: Server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === '/cdn-cgi/local/scheduled') {
        await inbox.pollSources()
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ outcome: 'ok' }))
        return
      }
      const body = ['GET', 'HEAD'].includes(req.method!)
        ? undefined
        : await readBodyWithLimit(req, 16 * 1024 * 1024)
      if (body === null) {
        res.writeHead(413)
        res.end('request body too large')
        req.destroy()
        return
      }
      const request = new Request(`http://${req.headers.host}${req.url}`, {
        method: req.method,
        headers: req.headers as any,
        body: body?.length ? new Uint8Array(body) : undefined,
      })
      const response = await app.fetch(request, bindings as any)
      res.writeHead(response.status, responseHeaders(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      console.error(error)
      if (!res.headersSent) res.writeHead(500)
      res.end('error')
    }
  })

  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    void (async () => {
      const authorization = req.headers.authorization ?? ''
      const token = authorization.replace(/^Bearer\s+/i, '')
      const vmId = worker.vmIdByToken.get(token) ?? ''
      const linkUrl = new URL('https://hatch.metaaivm.com/v1/noise')
      if (vmId) linkUrl.searchParams.set('vm_id', vmId)
      let response: Response
      try {
        response = await outbound(new Request(linkUrl, {
          headers: { upgrade: 'websocket', authorization },
        }))
      } catch {
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n')
        socket.destroy()
        return
      }
      const pairEnd = (response as Response).webSocket
      if (response.status === 200 || response.status === 404) {
        // Side-chat lookup answer: complete the Noise handshake and
        // reply to /chat/subscribe with this status.
        wss.handleUpgrade(req, socket, head, (ws: WsSocket) => {
          answerSideChatLookup(ws, response.status).catch((e) => { console.error('lookup responder', e); ws.close() })
        })
        return
      }
      if (response.status !== 101 || !pairEnd) {
        socket.write(`HTTP/1.1 ${response.status} Error\r\n\r\n`)
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, (ws: WsSocket) => {
        pairEnd.onBridgeSend = (data) => {
          if (ws.readyState === ws.OPEN) ws.send(data as any)
        }
        pairEnd.onBridgeClose = (code) => {
          try { ws.close(code) } catch { /* already closed */ }
        }
        ws.on('message', (data: Buffer) => {
          pairEnd.peer.deliver(
            data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
          )
        })
        ws.on('close', () => {
          if (pairEnd.peer.readyState < 2) {
            pairEnd.peer.readyState = 3
            pairEnd.peer.dispatchEvent(new Event('close'))
          }
        })
      })
    })()
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  worker.origin = `http://127.0.0.1:${address.port}`
  worker.linkUrl = `ws://127.0.0.1:${address.port}/v1/noise`
  running.push(worker)
  patchFetch()
  process.env.MUSE_LINK_URL_OVERRIDE = worker.linkUrl

  let closed = false
  return {
    url: new URL(worker.origin),
    async close() {
      if (closed) return
      closed = true
      const index = running.indexOf(worker)
      if (index >= 0) running.splice(index, 1)
      if (process.env.MUSE_LINK_URL_OVERRIDE === worker.linkUrl) {
        const next = running[running.length - 1]
        if (next) process.env.MUSE_LINK_URL_OVERRIDE = next.linkUrl
      }
      unpatchFetchIfIdle()
      // Stop the alarm timer without erasing the persisted alarm, so a
      // restart on the same path resumes it (deployment-restart tests).
      const internals = storage as any
      clearTimeout(internals.timer)
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      wss.close()
      try { internals.db.close() } catch { /* already closed */ }
      if (ownDir) rmSync(ownDir, { recursive: true, force: true })
    },
    async storedEvents() {
      return storage.sql
        .exec('SELECT key, type, state, text FROM events ORDER BY rowid')
        .toArray() as { key: string; type: string; state: string; text: string }[]
    },
    async failCredentialWrites(count: number) {
      const credentials = (inbox as any).credentials
      const put = credentials.put.bind(credentials)
      let failures = count
      credentials.put = async (...args: unknown[]) => {
        if (failures-- > 0) throw new Error('Fixture credential write failed')
        return put(...args)
      }
    },
    async scheduledAlarm() {
      return storage.getAlarm()
    },
    async setFixtureChat(vmId: string) {
      ;(inbox as any).queue.registerSideChat('Notifications', 'same-chat', vmId)
    },
  }
}

export async function startConfiguredWorker(...args: Parameters<typeof startWorker>) {
  const worker = await startWorker(...args)
  try {
    await worker.setFixtureChat('local-vm')
    return worker
  } catch (error) {
    await worker.close()
    throw error
  }
}

export async function waitForAssertion(check: () => void | Promise<void>) {
  const deadline = Date.now() + 5_000
  while (true) {
    try {
      return await check()
    } catch (error) {
      if (!(error instanceof AssertionError) || Date.now() >= deadline) throw error
      await delay(25)
    }
  }
}
