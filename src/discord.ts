import { z } from 'zod'
import type { BatchResult, Delivery } from './delivery.ts'

export type DiscordCheckpoint = { channelId: string; lastId?: string; retryAt?: number }

// Gamayun call-channel detection (2026-12-16, parity with the Pixel
// dist build and detect.py): in an allowed channel only, wake the
// handler on mention / vocative / reply to the bot, plus the
// form-based 「…w」 score, topic-less review calls, logbo/greeting,
// reset words, and temporary-instruction markers. Which channels
// are allowed is configuration (channel allowlist); the management
// guild is never added there. Reply wording is the handler's job
// (Gamayun voice, shared logbo ledger with platform=discord).
export type DiscordCallRouting = {
  botUserId: string
  callNames?: string[]
}
export type DiscordCallReason =
  | 'logbo' | 'reset' | 'w-score' | 'review' | 'temp-instruction'
  | 'mention' | 'vocative' | 'reply'
export type DiscordCallMessage = {
  content: string
  author: { id: string; bot?: boolean }
  mentions?: { id: string }[]
  referencedAuthorId?: string
}

export function classifyDiscordCall(
  message: DiscordCallMessage,
  routing: DiscordCallRouting,
): DiscordCallReason | null {
  if (!routing.botUserId || message.author.id === routing.botUserId) return null
  const mentioned = message.mentions?.some((m) => m.id === routing.botUserId) ?? false
  const replyToBot = message.referencedAuthorId === routing.botUserId
  const opening = message.content.split('\n', 1)[0].trimStart()
  const names = routing.callNames?.length ? routing.callNames : ['ガマユン']
  const called = names.some((name) =>
    opening.startsWith(name) &&
    /^(?:さん|くん|ちゃん)?(?:[、,，：:\s！!？?]|$)/.test(opening.slice(name.length)))
  const afterName = called
    ? opening.replace(/^[^、,，：:\s！!？?]+[、,，：:\s]*/, '').trim() : ''
  const addressed = called || mentioned || replyToBot
  if (addressed &&
      /ログボ|ログインボーナス|login\s*bonus|おはよう|おはよー|おはよっ|おはよ|おはー|おっはー|おっは|オハヨウ|オハヨー|オハヨ|オッハー|オッハ|こんにちは|こんちは|こんばんは|こんばんわ|(?:^|[\s、。！!？?〜～♪])おは(?:$|[\s、。！!？?〜～♪])/i
        .test(message.content)) return 'logbo'
  if (called &&
      (/全部忘れて(?![たる])|忘れて(?![たる])|(?:元|デフォルト)に戻(?:って(?![たる])|れ)|リセット(?:して|しろ|お願い|！|!|。|\s*$|ね(?:[！!。]|$)|よ(?:[！!。]|$))|初期化(?:して|しろ|お願い|！|!|。|\s*$|ね(?:[！!。]|$)|よ(?:[！!。]|$))/.test(afterName) ||
       /(?:^|[\s、。,，!！:：])clear(?:\s*(?:して|お願い))?\s*(?:[！!。]|$)/i.test(afterName)))
    return 'reset'
  const trimmed = message.content.trim()
  const wMatch = trimmed.match(/(?:…+|‥+|\.{3,})(?:[぀-ヿ一-鿿ー]{1,6})?[wWｗＷ]$/)
  if (wMatch && !trimmed.includes('http') &&
      /[぀-ヿ一-鿿■]/.test(trimmed.slice(0, wMatch.index))) return 'w-score'
  if (called &&
      /^(?:(?:最近|今)?(?:どうなの|どうなんだ|どうですか|どう)(?:[？?！!。\s]|ね|よ)*|(?:教えて|まとめて|要約して|レビュー(?:して)?)(?:ください|下さい)?(?:[？?！!。\s]|ね|よ)*|(?:何が起きてる|何があった|何かあった)(?:の)?(?:[？?！!。\s]|ね|よ)*|直近(?:の投稿)?(?:を)?(?:まとめて|教えて|見て|レビューして)(?:[？?！!。\s]|ね|よ)*)$/
        .test(afterName)) return 'review'
  if (called &&
      /として(?:振る舞って(?![たる])|振る舞え|演じて(?![たる])|演じろ|話して|喋って|しゃべって|答えて|返答して|返事して|対応して)|になりきって(?![たる])|になりきれ|の(?:ふり|フリ)をして|(?:身長|体重|年齢|大きさ|サイズ).{0,12}(?:になって(?![たる])|になれ|だよ|です|に設定|設定して|にして)|(?:これから|今から).{0,30}(?:だよ|です|になって(?![たる])|として|して)|(?:口調|語尾|話し方)を.{0,20}にして|.{1,20}になって(?![たる])|.{1,20}になれ(?:[！!。]|$)|の役を(?:やって|演じて)|名前は.{0,20}(?:だよ|です|に変更|にして)/
        .test(afterName)) return 'temp-instruction'
  if (mentioned) return 'mention'
  if (called) return 'vocative'
  if (replyToBot) return 'reply'
  return null
}
type Enqueue = (
  events: (Pick<Delivery, 'type' | 'text'> & { key: string; account?: string })[],
) => Promise<BatchResult>
export type DiscordRouting = {
  labels: string[]
  botUserId?: string
  // Discord author IDs (snowflakes) of trusted humans, e.g. the owner.
  // Kept for configuration compatibility; unaddressed human posts go
  // to the coordinator only, like any other unaddressed post, so one
  // message never fans out to every account by default.
  humanAuthorIds?: string[]
}

// Shared-bot routing: several Muses post through one bot account and sign
// posts "— Muse <Name>" (coordinator: "— Muse"). The signature is
// REQUIRED on shared-bot posts: it is the only sender signal available,
// because posts are made through each Muse's own connector, outside
// MuseKnock, so MuseKnock cannot record posting message IDs to exclude
// its own posts. An unsigned shared-bot post falls back to the
// coordinator ('muse'), which can bounce back to a sender who forgot
// to sign.
//
// Addressees are named in the opening line only ("Shot、…",
// "Shot、Sora、…", "SnowとSoraへ" — multiple addressees are allowed);
// names mentioned later in the body are references, not addressees.
// Longest match wins: "Muse Snow" / "Muse Shot" address only that
// account, and only a standalone "Muse" addresses the coordinator.
// The sender (from the trailing signature line) is never notified.
export function routeDiscordMessage(
  content: string,
  author: { id: string; bot?: boolean },
  routing: DiscordRouting,
): string[] {
  const labels = routing.labels.map((l) => l.toLowerCase())
  // Only a signature that is the whole final line counts. A signature
  // inside a quote or forward ("> — Muse Shot", or mid-line) must not
  // be mistaken for the sender.
  const signature = content.match(
    /(?:^|\n)[ \t]*[—-]\s*Muse(?:\s+([A-Za-z][A-Za-z0-9_-]*))?[ \t]*\n?$/,
  )
  const sender = signature
    ? (signature[1]?.toLowerCase() ?? 'muse')
    : undefined
  const body = signature ? content.slice(0, signature.index) : content
  const opening = body.split('\n', 1)[0]
  const addressed = new Set<string>()
  if (/全員へ|みんなへ|各位/.test(opening)) labels.forEach((l) => addressed.add(l))
  for (const label of labels) {
    if (label === 'muse') continue
    // "Muse <Name>" and a bare "<Name>" both address that account.
    if (new RegExp(`\\b(?:Muse\\s+)?${label}(?=[、とへさん：:\\s]|$)`, 'i').test(opening))
      addressed.add(label)
  }
  // Standalone "Muse" (not "Muse <Name>") addresses the coordinator.
  // The lookahead requires an addressee separator right after "Muse"
  // (not whitespace), so the "Muse" in "Muse Snow" never matches.
  if (labels.includes('muse') && /\bMuse(?=[、とへさん：:]|$)/.test(opening))
    addressed.add('muse')
  if (addressed.size) {
    if (sender) addressed.delete(sender)
    return labels.filter((l) => addressed.has(l))
  }
  const fromSharedBot = author.bot === true ||
    (routing.botUserId !== undefined && author.id === routing.botUserId)
  // Coordinator if present, else the primary (first) account, so a
  // single-account instance still receives unaddressed posts.
  const fallback = labels.includes('muse') ? 'muse' : labels[0]
  if (fromSharedBot)
    return fallback && sender !== fallback ? [fallback] : []
  // Unaddressed human posts go to the coordinator only. Fanning out
  // to every account made one message arrive once per account and
  // drew duplicate replies; addressees named in the opening line
  // (or "全員へ") still reach exactly those accounts.
  return fallback && sender !== fallback ? [fallback] : []
}
type Transport = (url: URL, init: RequestInit) => Promise<Response>
const snowflake = z.string().regex(/^[1-9]\d{0,19}$/)
const messageBody = z.object({
  content: z.string(),
  attachments: z.array(
    z.object({
      filename: z.string(),
      size: z.number().int().nonnegative(),
      content_type: z.string().optional(),
    }),
  ),
})
const message = messageBody.extend({
  id: snowflake,
  channel_id: snowflake,
  type: z.number().int(),
  author: z.object({ id: snowflake, username: z.string().max(80), bot: z.boolean().optional() }),
  message_reference: z.object({ type: z.number().int().optional() }).optional(),
  mentions: z.array(z.object({ id: snowflake })).optional(),
  referenced_message: z.object({
    author: z.object({ id: snowflake }),
  }).nullable().optional(),
  message_snapshots: z.array(z.object({ message: messageBody })).optional(),
})

type MessageBody = z.infer<typeof messageBody>

function summarizeBody(body: MessageBody, companion?: MessageBody) {
  // A forward shares one notification's excerpt budget with the forwarding message.
  const chars = Math.max(1000, 2000 - (companion?.content.length ?? 0))
  const attachments = Math.max(5, 10 - (companion?.attachments.length ?? 0))
  return {
    content: Array.from(body.content).slice(0, chars).join(''),
    attachments: body.attachments.slice(0, attachments).map((attachment) => ({
      filename: Array.from(attachment.filename).slice(0, 150).join(''),
      size: attachment.size,
      content_type: attachment.content_type?.slice(0, 128),
    })),
  }
}

const channel = z.object({ id: snowflake, type: z.literal(0) })
class DiscordBackoff extends Error {
  constructor(readonly seconds: number) {
    super('Discord rate limited')
  }
}

export async function pollDiscord(
  channelId: string,
  botToken: string,
  saved: DiscordCheckpoint | undefined,
  enqueue: Enqueue,
  fetchPage: Transport = fetch,
  routing?: DiscordRouting,
  callRouting?: DiscordCallRouting,
): Promise<DiscordCheckpoint> {
  if (!snowflake.safeParse(channelId).success || !botToken || /\s/.test(botToken)) {
    throw new Error('Invalid Discord channel or bot token')
  }
  const state = saved?.channelId === channelId ? saved : { channelId }
  if (state.retryAt && Date.now() < state.retryAt) return state
  const path = 'https://discord.com/api/v10/channels/' + channelId
  async function read(url: URL): Promise<unknown> {
    const response = await fetchPage(url, {
      headers: { Authorization: 'Bot ' + botToken },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status === 429) {
      const body = z
        .object({ retry_after: z.number().nonnegative() })
        .safeParse(await response.json().catch(() => null))
      const header = Number(response.headers.get('Retry-After'))
      const seconds = body.success
        ? body.data.retry_after
        : Number.isFinite(header) && header > 0
          ? header
          : 60
      throw new DiscordBackoff(seconds)
    }
    if (!response.ok) throw new Error('Discord API returned HTTP ' + response.status)
    return response.json()
  }
  try {
    const url = new URL(path + '/messages')
    if (!state.lastId) {
      const current = channel.safeParse(await read(new URL(path)))
      if (!current.success || current.data.id !== channelId)
        throw new Error('Expected a Discord guild text channel')
      url.searchParams.set('limit', '1')
      const started = Date.now()
      const [latest] = z
        .array(z.object({ id: snowflake, channel_id: z.literal(channelId) }))
        .max(1)
        .parse(await read(url))
      // An empty history also occurs when the bot lacks Read Message History.
      const startSnowflake = (BigInt(started - 1420070400000) << 22n).toString()
      return { channelId, lastId: latest?.id ?? startSnowflake }
    }
    url.search = new URLSearchParams({ after: state.lastId, limit: '10' }).toString()
    const history = z
      .array(message)
      .max(10)
      .parse(await read(url))
    if (history.some((m) => m.channel_id !== channelId))
      throw new Error('Unexpected Discord channel')
    const boundary = BigInt(state.lastId)
    // Discord returns each page newest first. Only messages newer than
    // the watermark are notified: edits to already-seen messages do
    // not re-notify (their IDs stay at or below the watermark).
    const fresh = history.reverse().filter((m) => BigInt(m.id) > boundary)
    const events = fresh
      .filter((m) => m.type === 0 || m.type === 19)
      .filter((m) => !callRouting || classifyDiscordCall({
        content: m.content, author: m.author, mentions: m.mentions,
        referencedAuthorId: m.referenced_message?.author.id,
      }, callRouting) !== null)
      .flatMap((m) => {
        const forward = m.message_reference?.type === 1 ? m.message_snapshots?.[0]?.message : undefined
        const event = {
          key: m.id,
          type: 'message',
          text: JSON.stringify({
            channel_id: channelId,
            id: m.id,
            author: m.author,
            ...summarizeBody(m, forward),
            forwarded: forward && summarizeBody(forward, m),
          }),
        }
        if (!routing) return [event]
        return routeDiscordMessage(m.content, m.author, routing)
          .map((account) => ({ ...event, account }))
      })
    // Each event's key is the Discord message ID; the delivery queue
    // deduplicates per destination, so re-polling the same page (e.g.
    // after a restart) cannot notify an account twice. The watermark
    // advances only after the enqueue is accepted; on 'limited' or an
    // enqueue failure the old checkpoint is kept and the page retried.
    if (events.length && (await enqueue(events)) !== 'accepted') return state
    return { channelId, lastId: fresh.at(-1)?.id ?? state.lastId }
  } catch (error) {
    if (error instanceof DiscordBackoff)
      return { ...state, retryAt: Date.now() + error.seconds * 1000 }
    throw error
  }
}
