import { homelinkNodeId } from './muse-device.ts'

// Multi-account support (2026-12-14): one instance serves every Muse
// account. Accounts are labels configured via MUSE_ACCOUNTS (comma
// separated, first entry is the primary/existing account). Adding an
// account is configuration only: append a label and set
// MUSE_SDK_TOKEN_<LABEL>. There is no fixed account limit.
export const accountLabel = /^[a-z][a-z0-9_-]{0,31}$/

export function accountLabels(env: Record<string, string | undefined>): string[] {
  const raw = env.MUSE_ACCOUNTS?.split(',').map(s => s.trim().toLowerCase()).filter(Boolean) ?? []
  const labels = [...new Set(raw.filter(l => accountLabel.test(l)))]
  return labels.length ? labels : ['default']
}

export function sdkTokenFor(
  env: Record<string, string | undefined>, label: string, primary: string,
): string | undefined {
  if (label === primary) return env.MUSE_SDK_TOKEN
  return env['MUSE_SDK_TOKEN_' + label.toUpperCase().replace(/-/g, '_')]
}

// The primary account keeps the historical node id (existing pairing);
// additional accounts get distinct ids derived from context + label.
export function nodeIdFor(contextId: string, label: string, primary: string): string {
  return label === primary
    ? homelinkNodeId(contextId)
    : homelinkNodeId(contextId + ':' + label)
}

export type AccountRegistryEntry = { label: string; pairing: string }
