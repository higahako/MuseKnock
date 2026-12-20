export type BatchResult = 'accepted' | 'limited' | 'missingDevice' | 'noDestination' | 'invalidBreaker' | 'credentialStorageUnavailable'
export type Delivery = { id: string; source: string; type: string; text: string }
export type Claim = Delivery & { attempt: string; sessionId: string; vmId: string; batch?: Delivery[] }
export type Outcome = 'sent' | 'unknown' | 'not_sent' | 'busy' | 'side_chat_missing'
export type DeliveryResult = { outcome: Outcome; reason: string }
