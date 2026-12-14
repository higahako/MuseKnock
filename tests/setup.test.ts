import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'

test('local setup prepares independent access tokens and preserves existing values', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'museknock-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const run = () =>
    execFileSync(
      process.execPath,
      [
        '--import',
        import.meta.resolve('tsx'),
        fileURLToPath(new URL('../scripts/setup.ts', import.meta.url)),
      ],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    )
  const vars = join(cwd, '.env')
  const output = run()
  const contents = await readFile(vars, 'utf8')
  const config = parseEnv(contents)
  const secretNames = ['HOOK_TOKEN', 'MCP_TOKEN', 'MCP_ADMIN_TOKEN', 'CREDENTIAL_ENCRYPTION_KEY']
  for (const name of secretNames) {
    assert.match(config[name]!, /^[a-f0-9]{64}$/)
    assert.ok(!output.includes(config[name]!))
  }
  assert.equal(new Set(secretNames.map((name) => config[name])).size, 4)
  assert.deepEqual(Object.keys(config).sort(), [...secretNames].sort())
  assert.equal((await stat(vars)).mode & 0o777, 0o600)
  run()
  assert.equal(await readFile(vars, 'utf8'), contents)

  await writeFile(vars, 'HOOK_TOKEN=existing\nMCP_TOKEN=reader\nMCP_ADMIN_TOKEN=admin\n')
  run()
  const existing = parseEnv(await readFile(vars, 'utf8'))
  assert.equal(existing.HOOK_TOKEN, 'existing')
  assert.match(existing.CREDENTIAL_ENCRYPTION_KEY!, /^[a-f0-9]{64}$/)

  for (const recovery of ['reader', 'two words']) {
    const invalid = 'MCP_TOKEN=reader\nMCP_RECOVERY_TOKEN=' + recovery + '\n'
    await writeFile(vars, invalid)
    assert.throws(run, /token/i)
    assert.equal(await readFile(vars, 'utf8'), invalid)
  }
  const reusedTelegram = 'MCP_ADMIN_TOKEN=shared\nTELEGRAM_WEBHOOK_SECRET=shared\n'
  await writeFile(vars, reusedTelegram)
  assert.throws(run, /distinct/i)
  assert.equal(await readFile(vars, 'utf8'), reusedTelegram)
  const publicToken = 'A'.repeat(64)
  for (const key of ['not-hex', '1'.repeat(63), publicToken.toLowerCase()]) {
    const invalid = 'HOOK_TOKEN=' + publicToken + '\nCREDENTIAL_ENCRYPTION_KEY=' + key + '\n'
    await writeFile(vars, invalid)
    assert.throws(run, /CREDENTIAL_ENCRYPTION_KEY/)
    assert.equal(await readFile(vars, 'utf8'), invalid)
  }
  await writeFile(vars, 'CREDENTIAL_ENCRYPTION_KEY=\n')
  run()
  assert.match(parseEnv(await readFile(vars, 'utf8')).CREDENTIAL_ENCRYPTION_KEY!, /^[a-f0-9]{64}$/)
})

test('the env template, package scripts and all quick starts agree on the required values', async () => {
  const initial = ['MCP_ADMIN_TOKEN', 'CREDENTIAL_ENCRYPTION_KEY', 'MUSE_SDK_TOKEN']
  const root = new URL('../', import.meta.url)
  const template = parseEnv(await readFile(new URL('.env.example', root), 'utf8'))
  for (const name of initial) assert.ok(name in template, name)
  assert.ok('MUSE_ACCOUNTS' in template || (await readFile(new URL('.env.example', root), 'utf8')).includes('MUSE_ACCOUNTS'))
  const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
  assert.equal(pkg.cloudflare, undefined)
  assert.equal(pkg.scripts.deploy, undefined)
  assert.match(pkg.scripts.build, /tsconfig\.build\.json/)
  assert.match(pkg.scripts.start, /--env-file=\.env/)
  assert.match(pkg.scripts.start, /dist\/node-server\.js/)
  for (const name of ['README.md', 'README.ja.md', 'README.zh-CN.md']) {
    const readme = await readFile(new URL(name, root), 'utf8')
    const quickStart = readme.split('\n## ')[1]
    const rows = [...quickStart.matchAll(/^\| `([A-Z_]+)` \|/gm)].map(row => row[1])
    assert.deepEqual(rows.sort(), [...initial].sort(), name)
    assert.ok(!readme.includes('workers.dev'), name)
  }
})
