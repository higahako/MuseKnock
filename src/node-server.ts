import { createServer } from 'node:http'
import { app } from './index.ts'
import { Inbox, type MuseBindings } from './inbox.ts'
import { NodeStorage } from './node-storage.ts'
const env = { ...process.env } as unknown as MuseBindings & Record<string,string|undefined>
const storage = new NodeStorage(process.env.MUSEKNOCK_DB || './museknock.db')
const inbox = new Inbox({ storage, id: { toString: () => 'personal-node' } }, env)
await inbox.ready
const bindings = { ...env, INBOX: inbox }
const port = Number(process.env.PORT || 8787), host = process.env.HOST || '127.0.0.1'
const server = createServer(async (req, res) => {
  try {
    const url = `http://${req.headers.host || host+':'+port}${req.url}`
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer)
    const body = chunks.length ? Buffer.concat(chunks) : undefined
    const request = new Request(url, { method: req.method, headers: req.headers as any, body: ['GET','HEAD'].includes(req.method!) ? undefined : body })
    // Behind a tunnel, public origin comes from forwarded headers (setup cookies/Origin checks)
    const proto = req.headers['x-forwarded-proto'], fhost = req.headers['x-forwarded-host']
    const finalReq = proto && fhost ? new Request(`${proto}://${fhost}${req.url}`, request) : request
    const response = await app.fetch(finalReq, bindings as any)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch (e) { console.error(e); res.writeHead(500); res.end('error') }
})
server.listen(port, host, () => console.log(`museknock listening ${host}:${port}`))
setInterval(() => { inbox.pollSources().catch(e=>console.error(e)) }, 5*60_000).unref()
setInterval(() => { inbox.alarm().catch(e=>console.error(e)) }, 60_000).unref() // watchdog tick
