import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyDiscordCall, pollDiscord, type DiscordCheckpoint } from '../src/discord.ts'

const channel = '111000000000000011'
const token = 'test-discord-bot-token'
const ids = Array.from({ length: 26 }, (_, n) => (111000000000000020n + BigInt(n)).toString())
function message(id: string, content = id) {
  return {
    id,
    channel_id: channel,
    author: { id: '111000000000000017', username: 'Muse' },
    type: 0,
    content,
    attachments: [],
  }
}
const noEvents = async () => {
  throw new Error('Unexpected delivery')
}
function history(rows: ReturnType<typeof message>[], urls: URL[] = []) {
  return async (url: URL, init: RequestInit) => {
    urls.push(url)
    assert.equal(url.origin, 'https://discord.com')
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bot ' + token)
    assert.equal(init.redirect, 'manual')
    if (url.pathname.endsWith('/' + channel)) return Response.json({ id: channel, type: 0 })
    assert.equal(url.pathname, '/api/v10/channels/' + channel + '/messages')
    const after = url.searchParams.get('after')
    const limit = Number(url.searchParams.get('limit'))
    const chunk = after
      ? rows.filter((m) => BigInt(m.id) > BigInt(after)).slice(0, limit)
      : rows.slice(-limit)
    return Response.json(chunk.toReversed())
  }
}

test('Discord starts at the latest message and advances through the oldest ten new snowflakes at a time', async () => {
  const urls: URL[] = []
  const rows = ids.map((id) => message(id))
  const base = await pollDiscord(
    channel,
    token,
    undefined,
    noEvents,
    history(rows.slice(0, 2), urls),
  )
  assert.equal(base.lastId, ids[1])
  assert.equal(urls.at(-1)?.searchParams.get('limit'), '1')
  const seen: string[] = []
  const accept: Parameters<typeof pollDiscord>[3] = async (events) => {
    seen.push(...events.map((event) => event.key))
    return 'accepted'
  }
  let state: DiscordCheckpoint = base
  for (let page = 0; page < 3; page++)
    state = await pollDiscord(channel, token, state, accept, history(rows, urls))
  assert.equal(state.lastId, ids.at(-1))
  assert.deepEqual(seen, ids.slice(2))
  assert.equal(urls.at(-1)?.searchParams.get('after'), ids[21])
  assert.deepEqual(
    await pollDiscord(channel, token, base, async () => 'limited', history(rows)),
    base,
  )
  const empty = await pollDiscord(channel, token, undefined, noEvents, history([]))
  assert.ok(BigInt(empty.lastId!) > 0n)
})

test('Discord retains attachment metadata, excludes URLs and system messages, and validates the channel', async () => {
  const state = { channelId: channel, lastId: ids[0] }
  const attach = {
    id: '22',
    filename: 'report.png',
    size: 42,
    content_type: 'image/png',
    url: 'https://example.test/temporary',
  }
  const saved = await pollDiscord(
    channel,
    token,
    state,
    async (events) => {
      assert.equal(events.length, 1)
      const [event] = events
      assert.equal(event.type, 'message')
      const text = JSON.parse(event.text)
      assert.equal(text.content, 'file')
      assert.deepEqual(text.attachments, [
        { filename: 'report.png', size: 42, content_type: 'image/png' },
      ])
      return 'accepted'
    },
    async () =>
      Response.json([
        { ...message(ids[2]), type: 6 },
        { ...message(ids[1], 'file'), attachments: [attach] },
      ]),
  )
  assert.equal(saved.lastId, ids[2])
  await assert.rejects(
    pollDiscord(channel, token, undefined, noEvents, async () =>
      Response.json({ id: channel, type: 1 }),
    ),
  )
  await assert.rejects(
    pollDiscord(channel, token, state, noEvents, async () =>
      Response.json([{ ...message(ids[1]), channel_id: '222' }]),
    ),
  )
  await assert.rejects(
    pollDiscord(channel, token, state, noEvents, async () => new Response(null, { status: 403 })),
  )
})

test('Discord respects retry_after without moving the message cursor or sending another request', async () => {
  const previous = { channelId: channel, lastId: ids[0] }
  const limited = await pollDiscord(channel, token, previous, noEvents, async () =>
    Response.json({ retry_after: 610.5 }, { status: 429 }),
  )
  assert.equal(limited.lastId, previous.lastId)
  assert.ok(limited.retryAt! > Date.now() + 600000)
  const delayed = await pollDiscord(channel, token, limited, noEvents, () =>
    assert.fail('Retry-After still applies'),
  )
  assert.deepEqual(delayed, limited)
})

test('Discord delivers bounded forwarded text and attachment metadata under the forwarding message ID', async () => {
  const forward = {
    ...message(ids[1], ''),
    message_reference: { type: 1, message_id: ids[0], channel_id: channel },
    message_snapshots: [{ message: {
      content: '🌱'.repeat(2010),
      attachments: Array.from({ length: 12 }, () => ({
        filename: 'report.png', size: 3, content_type: 'image/png', url: 'https://example.test/private',
      })),
    } }],
  }
  const state = await pollDiscord(channel, token, { channelId: channel, lastId: ids[0] }, async events => {
    assert.equal(events.length, 1)
    assert.equal(events[0].key, ids[1])
    const text = JSON.parse(events[0].text)
    assert.equal(text.forwarded.content, '🌱'.repeat(2000))
    assert.deepEqual(text.forwarded.attachments, Array(10).fill({
      filename: 'report.png', size: 3, content_type: 'image/png',
    }))
    assert.deepEqual(text.author, forward.author)
    assert.equal(text.content, '')
    return 'accepted'
  }, history([forward]))
  assert.equal(state.lastId, ids[1])
})

test('Discord keeps both portions of a large forward within the notification byte limit', async () => {
  const escaped = String.fromCharCode(2)
  const body = {
    content: escaped.repeat(2000),
    attachments: Array(10).fill({ filename: escaped.repeat(150), size: 7, content_type: escaped.repeat(128) }),
  }
  await pollDiscord(channel, token, { channelId: channel, lastId: ids[0] }, async ([event]) => {
    assert.ok(Buffer.byteLength(event.text) <= 32 * 1024)
    const text = JSON.parse(event.text)
    assert.ok(text.content.length && text.forwarded.content.length)
    assert.ok(text.attachments.length && text.forwarded.attachments.length)
    return 'accepted'
  }, async () => Response.json([{
    ...message(ids[1]), ...body, message_reference: { type: 1 }, message_snapshots: [{ message: body }],
  }]))
})

import { routeDiscordMessage } from '../src/discord.ts'
const routing = {
  labels: ['snow', 'sora', 'shot', 'sage', 'muse'],
  botUserId: '999',
  humanAuthorIds: ['123'],
}
const bot = { id: '999', bot: true }
test('Discord routing: addressed account only, sender excluded', () => {
  assert.deepEqual(routeDiscordMessage('Shot、レビューお願い\n— Muse Snow', bot, routing), ['shot'])
  assert.deepEqual(routeDiscordMessage('SnowとSoraへ\n— Muse', bot, routing), ['snow', 'sora'])
  // Multiple addressees in the opening line are allowed.
  assert.deepEqual(routeDiscordMessage('Shot、Sora、確認を\n— Muse Snow', bot, routing),
    ['sora', 'shot'])
  assert.deepEqual(routeDiscordMessage('Muse、確認を\n— Muse Shot', bot, routing), ['muse'])
  assert.deepEqual(routeDiscordMessage('Muse Snowへ。Snow自身の投稿\n— Muse Snow', bot, routing), [])
  assert.deepEqual(routeDiscordMessage('全員へ連絡\n— Muse', bot, routing),
    ['snow', 'sora', 'shot', 'sage'])
  // "全員へ" later in the body is a reference, not an addressee.
  assert.deepEqual(routeDiscordMessage('報告です\n全員へ共有済み\n— Muse Snow', bot, routing),
    ['muse'])
  // Unaddressed shared-bot report goes to the coordinator only.
  assert.deepEqual(routeDiscordMessage('完了報告です\n— Muse Snow', bot, routing), ['muse'])
  assert.deepEqual(routeDiscordMessage('調整します\n— Muse', bot, routing), [])
  // Names after the opening line are references, not addressees.
  assert.deepEqual(routeDiscordMessage('Shot、本文でSnowに触れても宛先はShotだけ\n— Muse', bot, routing), ['shot'])
})

test('Discord routing: longest match, standalone Muse only for coordinator', () => {
  // "Muse <Name>" must not also notify the coordinator.
  assert.deepEqual(routeDiscordMessage('Muse Snowへ確認\n— Muse Shot', bot, routing), ['snow'])
  assert.deepEqual(routeDiscordMessage('Muse Shot、Muse Soraへ\n— Muse', bot, routing),
    ['sora', 'shot'])
  assert.deepEqual(routeDiscordMessage('Muse Snow、Museへ\n— Muse Shot', bot, routing),
    ['snow', 'muse'])
  assert.deepEqual(routeDiscordMessage('Museへ確認\n— Muse Snow', bot, routing), ['muse'])
})

test('Discord routing: signature is the final line only', () => {
  // A quoted signature must not be mistaken for the sender: the real
  // sender is Snow, so Shot is still notified.
  assert.deepEqual(
    routeDiscordMessage('Shot、引用します\n> — Muse Shot\n— Muse Snow', bot, routing),
    ['shot'])
  // A signature-like ending inside a quote, with no real signature,
  // does not exclude Shot either.
  assert.deepEqual(
    routeDiscordMessage('Shot、転載です\n> 前回の結論 — Muse Shot', bot, routing),
    ['shot'])
})

test('Discord routing: human allowlist by author ID', () => {
  const owner = { id: '123' }
  const stranger = { id: '456' }
  // Allowlisted human, unaddressed: coordinator only (no fan-out).
  assert.deepEqual(routeDiscordMessage('おはよう', owner, routing), ['muse'])
  // Explicit "everyone" addressing still reaches every account.
  assert.deepEqual(routeDiscordMessage('全員へ連絡', owner, routing),
    ['snow', 'sora', 'shot', 'sage', 'muse'])
  // Non-allowlisted human, unaddressed: coordinator only.
  assert.deepEqual(routeDiscordMessage('おはよう', stranger, routing), ['muse'])
  // Addressed posts reach only the addressee, whoever wrote them.
  assert.deepEqual(routeDiscordMessage('Shot、お願い', stranger, routing), ['shot'])
  assert.deepEqual(routeDiscordMessage('Shot、お願い', owner, routing), ['shot'])
  // Without an allowlist configured, no human fans out to everyone.
  assert.deepEqual(
    routeDiscordMessage('おはよう', owner, { labels: routing.labels, botUserId: '999' }),
    ['muse'])
})

test('Discord routing: dedup keys, watermark after acceptance, edits do not re-notify', async () => {
  const rows = [
    { ...message(ids[1], 'Shot、Sora、確認を\n— Muse Snow'), edited_timestamp: null },
    { ...message(ids[2], 'Snowへ\n— Muse Shot'), edited_timestamp: null },
  ]
  const state = { channelId: channel, lastId: ids[0] }
  const batches: any[] = []
  const saved = await pollDiscord(channel, token, state, async (events) => {
    batches.push(events)
    return 'accepted'
  }, history(rows), routing)
  assert.equal(saved.lastId, ids[2])
  // One event per destination, all keyed by the Discord message ID so
  // the queue deduplicates per destination on a re-poll.
  assert.deepEqual(
    batches[0].map((e: any) => [e.key, e.account]),
    [[ids[1], 'sora'], [ids[1], 'shot'], [ids[2], 'snow']])
  // Enqueue not accepted: watermark does not advance.
  assert.deepEqual(
    await pollDiscord(channel, token, state, async () => 'limited', history(rows), routing),
    state)
  // Enqueue failure: poll rejects, checkpoint is not advanced by caller.
  await assert.rejects(pollDiscord(channel, token, state, async () => {
    throw new Error('queue unavailable')
  }, history(rows), routing))
  // An edited already-seen message (ID at/below the watermark) is not
  // re-notified; only genuinely new messages are delivered.
  const edited = [
    { ...message(ids[1], 'Shot、編集後の本文\n— Muse Snow'),
      edited_timestamp: '2026-12-15T00:00:00.000Z' },
    { ...message(ids[3], 'Soraへ\n— Muse Snow'), edited_timestamp: null },
  ]
  const seen: string[] = []
  const after = await pollDiscord(
    channel, token, { channelId: channel, lastId: ids[2] },
    async (events) => { seen.push(...events.map((e) => e.key)); return 'accepted' },
    history(edited), routing)
  assert.deepEqual(seen, [ids[3]])
  assert.equal(after.lastId, ids[3])
})

test('Gamayun call detection: logbo/reset/w-score/review/temp/vocative', () => {
  const routing = { botUserId: '1579176108866146525' }
  const msg = (content: string) => ({
    content, author: { id: '111000000000000017' }, mentions: [],
  })
  assert.equal(classifyDiscordCall(msg('ガマユン、おはよう'), routing), 'logbo')
  assert.equal(classifyDiscordCall(msg('おはよう'), routing), null)
  assert.equal(classifyDiscordCall(msg('ガマユン、ログボ'), routing), 'logbo')
  assert.equal(classifyDiscordCall(msg('ガマユン、全部忘れて'), routing), 'reset')
  assert.equal(classifyDiscordCall(msg('ガマユン、リセットして'), routing), 'reset')
  assert.equal(classifyDiscordCall(msg('そん…発電w'), routing), 'w-score')
  assert.equal(classifyDiscordCall(msg('すごい…ww'), routing), null)
  assert.equal(classifyDiscordCall(msg('ガマユン、どうなの？'), routing), 'review')
  assert.equal(classifyDiscordCall(msg('ガマユン、猫として振る舞って'), routing), 'temp-instruction')
  assert.equal(classifyDiscordCall(msg('ガマユン、起きてる？'), routing), 'vocative')
  assert.equal(classifyDiscordCall(msg('ただの雑談'), routing), null)
  assert.equal(classifyDiscordCall(
    { content: 'ガマユン、おはよう', author: { id: routing.botUserId } }, routing), null)
})
