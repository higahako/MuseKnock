import WebSocketImpl from 'ws'
import type { DeliveryResult, Outcome } from '../delivery.ts'
import { sideChatId } from '../muse-device.ts'
import { startNoise } from './noise.ts'
import {
  bodyEnvelope,
  cancelEnvelope,
  ControlMessages,
  controlMessage,
  fragments,
  requestEnvelope,
  ResponseFrames,
} from './wire.ts'

export type Vm = { noiseHost: string; vmId: string; vmToken: string }

const controlStream = 1
const lookupStream = 2
const postStream = 3

function readPackets(socket: WebSocket, signal: AbortSignal) {
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      start(controller) {
        let stopped = false
        function stop() {
          if (stopped) return
          stopped = true
          controller.error(new Error('Muse Link connection ended'))
        }
        socket.addEventListener('message', ({ data }) => {
          if (stopped) return
          if (
            !(data instanceof ArrayBuffer) ||
            data.byteLength < 16 ||
            data.byteLength > 65_535 ||
            (controller.desiredSize ?? 0) <= 0
          ) {
            stop()
            return
          }
          controller.enqueue(new Uint8Array(data))
        })
        socket.addEventListener('close', () => {
          if (stopped) return
          stopped = true
          controller.close()
        })
        socket.addEventListener('error', stop)
        signal.addEventListener('abort', stop, { once: true })
        if (signal.aborted) stop()
      },
    },
    { highWaterMark: 32 },
  )
  const reader = stream.getReader()
  return async () => {
    const { value, done } = await reader.read()
    if (done) throw new Error('Muse Link connection closed')
    return value
  }
}

async function openChannel(socket: WebSocket, signal: AbortSignal) {
  socket.binaryType = 'arraybuffer'
  const receive = readPackets(socket, signal)
  function send(data: Uint8Array<ArrayBuffer>) {
    signal.throwIfAborted()
    if (socket.readyState !== WebSocket.OPEN) throw new Error('Muse Link connection closed')
    socket.send(data)
  }
  const handshake = await startNoise()
  send(handshake.message1)
  const keys = await handshake.finish(await receive())
  send(keys.message3)
  const frames = new ResponseFrames()
  return {
    async write(envelope: Uint8Array) {
      for (const part of fragments(envelope)) {
        send(await keys.encrypt(part))
      }
    },
    async read() {
      while (true) {
        const frame = frames.push(await keys.decrypt(await receive()))
        if (frame) return frame
      }
    },
  }
}

function subscribeRequest(stream: number, sessionId: string) {
  return requestEnvelope(
    stream,
    '/chat/subscribe',
    [
      ['Content-Type', 'application/json'],
      ['Accept', 'application/x-ndjson'],
      ['x-request-id', crypto.randomUUID()],
      ['x-app-id', 'musegadget'],
    ],
    new TextEncoder().encode(JSON.stringify({ session_id: sessionId })),
  )
}

function chatExists(status: number | undefined) {
  if (status === 404) return false
  if (status !== undefined && status >= 200 && status < 300) return true
  throw new Error('Side chat lookup failed')
}

// Delivery result is {outcome, reason}. reason records the failure
// stage/kind for delivery_attempts (2026-12-18): pre-post refusals
// while the destination session is busy used to collapse into a
// generic 'not_sent' with 60s retry, because only a 429 on the post
// stream was classified 'busy'. A 429/409 at any stage is busy;
// other pre-post control/lookup refusals keep outcome 'not_sent'
// with a staged reason and store.ts escalates repeats to busy retry.
function result(outcome: Outcome, reason?: string): DeliveryResult {
  return { outcome, reason: reason ?? outcome }
}
function statusResult(stage: string, status: number): DeliveryResult {
  if (status === 429 || status === 409) return result('busy', `busy:${stage}_status_${status}`)
  return result('not_sent', `not_sent:${stage}_status_${status}`)
}

export async function sendOverLink(
  socket: WebSocket,
  nodeId: string,
  sessionId: string,
  message: string,
  signal: AbortSignal,
): Promise<DeliveryResult> {
  let failure: Outcome = 'not_sent'
  let stage = 'connect'
  try {
    const { write, read } = await openChannel(socket, signal)
    stage = 'control'
    const registration = crypto.randomUUID()
    await write(requestEnvelope(controlStream, '/link-control', []))
    await write(
      bodyEnvelope(
        controlStream,
        controlMessage({
          type: 'req',
          id: registration,
          method: 'link.register',
          params: {
            node_id: nodeId,
            display_name: 'MuseKnock',
            platform: 'linux',
            version: '0.1.0',
            device_family: 'gadget',
            model_id: 'museknock',
            metadata: { model_name: 'MuseKnock' },
            is_wakeup_supported: false,
            commands_v2: {},
          },
        }),
      ),
    )

    const messages = new ControlMessages()
    let awaitingStream = controlStream
    let chatStatus: number | undefined
    let chatBytes = 0
    let acknowledgement = ''
    const decoder = new TextDecoder('utf-8', { fatal: true })
    while (true) {
      const frame = await read()
      if (frame.stream !== controlStream && frame.stream !== awaitingStream) continue
      if (frame.reset) return result(failure, `${failure}:${stage}_reset`)
      if (frame.stream === controlStream) {
        if (frame.status !== undefined && (frame.status < 200 || frame.status >= 300))
          return statusResult('control', frame.status)
        if (frame.ended) return result('not_sent', 'not_sent:control_closed')
        for (const reply of messages.push(frame.body)) {
          if (reply.event === 'link.unpaired' || reply.event === 'node.unpaired')
            return result('not_sent', 'not_sent:unpaired')
          if (awaitingStream !== controlStream || reply.id !== registration || reply.method !== undefined) continue
          if (reply.error || reply.ok === false)
            return result('not_sent', 'not_sent:registration_rejected')
          awaitingStream = lookupStream
          stage = 'lookup'
          await write(subscribeRequest(lookupStream, sessionId))
        }
      } else if (frame.stream === lookupStream) {
        if (frame.status === 404) return result('side_chat_missing')
        if (frame.status === undefined || frame.status < 200 || frame.status >= 300)
          return statusResult('lookup', frame.status ?? 0)
        if (!frame.ended) await write(cancelEnvelope(lookupStream))
        awaitingStream = postStream
        const headers: [string, string][] = [
          ['Content-Type', 'application/json'],
          ['x-request-id', crypto.randomUUID()],
          ['x-app-id', 'musegadget'],
        ]
        const body = new TextEncoder().encode(
          JSON.stringify({
            message,
            output_modality: 'text',
            device_id: nodeId,
            session_id: sessionId,
          }),
        )
        if (body.length <= 64 * 1024) {
          await write(requestEnvelope(postStream, '/chat/stream', headers, body))
        } else {
          await write(requestEnvelope(postStream, '/chat/stream', headers))
          for (let start = 0; start < body.length; start += 16 * 1024) {
            const end = Math.min(start + 16 * 1024, body.length)
            await write(bodyEnvelope(postStream, body.subarray(start, end), end === body.length))
          }
        }
        // The socket now has the complete request. Retrying after a lost acknowledgement could post twice.
        failure = 'unknown'
        stage = 'post'
      } else {
        if (frame.status !== undefined) {
          if (chatStatus !== undefined || frame.status < 100 || frame.status > 599)
            throw new Error('Invalid Muse response status')
          if (frame.status === 429 || frame.status === 409) return statusResult('post', frame.status)
          chatStatus = frame.status
        }
        chatBytes += frame.body.length
        if (chatStatus === undefined || chatBytes > 1024 * 1024)
          throw new Error('Invalid Muse response body')
        acknowledgement += decoder.decode(frame.body, { stream: !frame.ended })
        if (frame.ended) {
          if (chatStatus < 200 || chatStatus >= 300) return result('unknown', `unknown:post_status_${chatStatus}`)
          const reply: unknown = JSON.parse(acknowledgement)
          return reply !== null && typeof reply === 'object' && !Array.isArray(reply)
            ? result('sent')
            : result('unknown', 'unknown:post_bad_ack')
        }
      }
    }
  } catch (error) {
    const timedOut = signal?.aborted || (error as Error)?.message === 'timeout'
    return result(failure, `${failure}:${stage}_${timedOut ? 'timeout' : 'failed'}`)
  }
}

async function withLink<T>(
  vm: Vm,
  timeout: number,
  run: (socket: WebSocket, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  let socket: WebSocketImpl | undefined
  try {
    const override = process.env.MUSE_LINK_URL_OVERRIDE
    const url = override ? new URL(override) : new URL('wss://' + vm.noiseHost + '/v1/noise')
    if (!override) url.searchParams.set('vm_id', vm.vmId)
    socket = new WebSocketImpl(url, { headers: { Authorization: 'Bearer ' + vm.vmToken }, signal: controller.signal } as any)
    await new Promise<void>((resolve, reject) => {
      socket!.once('open', resolve); socket!.once('error', reject)
      controller.signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true })
    })
    return await run(socket as unknown as WebSocket, controller.signal)
  } finally {
    clearTimeout(timer); controller.abort()
    try { if (socket && socket.readyState < 2) socket.close(1000) } catch {}
  }
}

export async function sendSideChat(
  vm: Vm,
  nodeId: string,
  sessionId: string,
  message: string,
): Promise<DeliveryResult> {
  if (!nodeId || !sideChatId.test(sessionId)) return result('not_sent', 'not_sent:invalid_target')
  try {
    return await withLink(vm, 75_000, (socket, signal) =>
      sendOverLink(socket, nodeId, sessionId, message, signal),
    )
  } catch (error) {
    if ((error as Error)?.message === 'timeout') {
      return result('not_sent', 'not_sent:connect_timeout')
    }
    // WebSocket upgrade refusals (2026-12-21): record the HTTP
    // status / error code instead of a generic network reason, so
    // a busy destination (429/409) is classified busy at connect
    // stage too and other refusals are distinguishable in
    // delivery_attempts.
    const message = String((error as Error)?.message ?? '')
    const status = message.match(/Unexpected server response:\s*(\d{3})/)?.[1]
      ?? message.match(/\b(429|409)\b/)?.[1]
    if (status === '429' || status === '409') {
      return result('busy', `busy:connect_status_${status}`)
    }
    if (status) return result('not_sent', `not_sent:network_status_${status}`)
    const code = String((error as { code?: unknown })?.code ?? '')
      .toLowerCase().replace(/[^a-z0-9_]/g, '')
    return result('not_sent', code ? `not_sent:network_${code}` : 'not_sent:network')
  }
}

export function sideChatExists(vm: Vm, sessionId: string): Promise<boolean> {
  return withLink(vm, 15_000, async (socket, signal) => {
    const { write, read } = await openChannel(socket, signal)
    await write(subscribeRequest(1, sessionId))
    const frame = await read()
    if (frame.stream !== 1 || frame.reset) throw new Error('Invalid side chat lookup response')
    return chatExists(frame.status)
  })
}
