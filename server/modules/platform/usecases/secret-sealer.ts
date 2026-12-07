import { decryptConnectorPayload, encryptConnectorPayload } from '../domain/connector-credentials'
import type { SecretSealer } from '../ports'

export function createSecretSealer(secret: () => string): SecretSealer {
  return {
    seal: (value) => encryptConnectorPayload(secret(), value),
    open: (envelope) => decryptConnectorPayload(secret(), envelope),
  }
}
