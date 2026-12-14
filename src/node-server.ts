import { createServer } from 'node:http'
import { app } from './index.ts'
import { Inbox, type MuseBindings } from './inbox.ts'
import { NodeStorage } from './node-storage.ts'
import {
  forwardedOrigin, maxBodyBytes, readBodyWithLimit, responseHeaders, trustProxyEnabled,
} from './node-http.ts'
const env = { ...process.env } as unknown as MuseBindings & Record<string,string|undefined>
const storage = new NodeStorage(process.env.MUSEKNOCK_DB || './museknock.db')
const inbox = new Inbox({ storage, id: { toString: () => 'personal-node' } }, env)
await inbox.ready
const bindings = { ...env, INBOX: inbox }
const port = Number(process.env.PORT || 8787), host = process.env.HOST || '127.0.0.1'
const trustProxy = trustProxyEnabled(process.env)
const bodyLimit = maxBodyBytes(process.env)
const server = createServer(async (req, res) => {
  try {
    const body = ['GET','HEAD'].includes(req.method!)
      ? undefined
      : await readBodyWithLimit(req, bodyLimit)
    if (body === null) {
      res.writeHead(413, { 'content-type': 'text/plain' })
      res.end('request body too large')
      req.destroy()
      return
    }
    // Behind a trusted tunnel/proxy (TRUST_PROXY=1), the public origin
    // comes from forwarded headers (setup cookies/Origin checks). They
    // are ignored by default so direct clients cannot spoof the origin.
    const origin = forwardedOrigin(req.headers, trustProxy)
      ?? `http://${req.headers.host || host+':'+port}`
    const request = new Request(`${origin}${req.url}`, {
      method: req.method,
      headers: req.headers as any,
      body: body?.length ? new Uint8Array(body) : undefined,
    })
    const response = await app.fetch(request, bindings as any)
    res.writeHead(response.status, responseHeaders(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch (e) { console.error(e); res.writeHead(500); res.end('error') }
})
server.listen(port, host, () => console.log(`museknock listening ${host}:${port}`))
const pollSeconds = Math.min(3600, Math.max(15,
  Number(process.env.DISCORD_POLL_INTERVAL_SECONDS) || 300))
setInterval(() => { inbox.pollSources().catch(e=>console.error(e)) }, pollSeconds*1000).unref()
inbox.pollSources().catch(e=>console.error(e))
setInterval(() => { inbox.alarm().catch(e=>console.error(e)) }, 60_000).unref() // watchdog tick
