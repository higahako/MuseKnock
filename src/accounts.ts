import { homelinkNodeId } from './muse-device.ts'

// Multi-account support (2026-12-14): one instance serves every Muse
// account. Accounts are labels configured via MUSE_ACCOUNTS (comma
// separated, first entry is the primary/existing account). Adding an
// account is configuration only: append a label and set
// MUSE_SDK_TOKEN_<LABEL>. There is no fixed account limit.
export const accountLabel = /^[a-z][a-z0-9_-]{0,31}$/

function sdkTokenEnvName(label: string): string {
  return 'MUSE_SDK_TOKEN_' + label.toUpperCase().replace(/-/g, '_')
}

export function accountLabels(env: Record<string, string | undefined>): string[] {
  const configured = env.MUSE_ACCOUNTS
  if (configured === undefined || configured.trim() === '') return ['default']
  const labels = configured.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (!labels.length)
    throw new Error('MUSE_ACCOUNTS is set but contains no account labels')
  // Fail loudly at startup: silently dropping an invalid label (or
  // falling back to 'default') would quietly shrink the account set.
  for (const label of labels) {
    if (!accountLabel.test(label))
      throw new Error(
        `Invalid MUSE_ACCOUNTS label "${label}": use a lowercase letter, ` +
        'then lowercase letters, digits, "_" or "-" (max 32 characters)')
  }
  const seen = new Set<string>()
  const envNames = new Map<string, string>()
  for (const label of labels) {
    if (seen.has(label))
      throw new Error(`Duplicate MUSE_ACCOUNTS label "${label}"`)
    seen.add(label)
    // Labels such as "a-b" and "a_b" would share one SDK-token env var.
    const envName = sdkTokenEnvName(label)
    const clash = envNames.get(envName)
    if (clash !== undefined)
      throw new Error(
        `MUSE_ACCOUNTS labels "${clash}" and "${label}" collide on ${envName}; rename one`)
    envNames.set(envName, label)
  }
  return labels
}

export function sdkTokenFor(
  env: Record<string, string | undefined>, label: string, primary: string,
): string | undefined {
  if (label === primary) return env.MUSE_SDK_TOKEN
  return env[sdkTokenEnvName(label)]
}

// The primary account keeps the historical node id (existing pairing);
// additional accounts get distinct ids derived from context + label.
export function nodeIdFor(contextId: string, label: string, primary: string): string {
  return label === primary
    ? homelinkNodeId(contextId)
    : homelinkNodeId(contextId + ':' + label)
}

export type AccountRegistryEntry = { label: string; pairing: string }
