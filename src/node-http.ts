// Helpers for the plain-Node HTTP front end (src/node-server.ts), split
// out so the proxy-trust, body-limit and header handling are testable
// without starting a server.

// X-Forwarded-Proto/Host are only honoured when the operator opts in
// with TRUST_PROXY=1 (or "true"), i.e. the instance sits behind a
// tunnel/reverse proxy that strips client-supplied forwarded headers.
// By default they are ignored, so a direct client cannot spoof the
// public origin used for setup cookies and Origin checks.
export function trustProxyEnabled(env: Record<string, string | undefined>): boolean {
  const value = env.TRUST_PROXY?.trim().toLowerCase()
  return value === '1' || value === 'true'
}

type HeaderValue = string | string[] | undefined

function firstHeaderValue(value: HeaderValue): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  return raw?.split(',')[0]?.trim() || undefined
}

export function forwardedOrigin(
  headers: Record<string, HeaderValue>,
  trustProxy: boolean,
): string | null {
  if (!trustProxy) return null
  const proto = firstHeaderValue(headers['x-forwarded-proto'])?.toLowerCase()
  const host = firstHeaderValue(headers['x-forwarded-host'])
  if (proto !== 'http' && proto !== 'https') return null
  // Host must be a plain authority (host[:port]); reject anything that
  // could smuggle a path, credentials or whitespace into the origin.
  if (!host || !/^[A-Za-z0-9._~!$&'()*+,;=\[\]-]+(:\d{1,5})?$/.test(host)) return null
  return `${proto}://${host}`
}

export const defaultMaxBodyBytes = 1024 * 1024

export function maxBodyBytes(env: Record<string, string | undefined>): number {
  const parsed = Number(env.MUSEKNOCK_MAX_BODY_BYTES)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : defaultMaxBodyBytes
}

// Reads a request body with a hard cap. Returns null as soon as the cap
// is exceeded instead of buffering an unbounded body.
export async function readBodyWithLimit(
  stream: AsyncIterable<Buffer | Uint8Array>,
  limit: number,
): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of stream) {
    total += chunk.length
    if (total > limit) return null
    chunks.push(Buffer.from(chunk))
  }
  return chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0)
}

// Headers for Node's writeHead. Multiple Set-Cookie values must stay
// separate; Object.fromEntries(response.headers) would collapse them
// into one comma-joined header.
export function responseHeaders(headers: Headers): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  headers.forEach((value, name) => {
    if (name.toLowerCase() !== 'set-cookie') out[name] = value
  })
  const cookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  if (cookies.length) out['set-cookie'] = cookies
  else {
    const single = headers.get('set-cookie')
    if (single) out['set-cookie'] = single
  }
  return out
}
