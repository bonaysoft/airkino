import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import type { SecretSealer } from '@server/usecases/ports'

/**
 * Seals values with AES-GCM under the instance's credentials secret, like connector and storage
 * credentials. The secret is read when a value is sealed or opened, so an instance without one
 * still starts and only fails where credentials are needed.
 */
export function createSecretSealer(secret: () => string): SecretSealer {
  return {
    seal: (value) => encryptConnectorPayload(secret(), value),
    open: (envelope) => decryptConnectorPayload(secret(), envelope),
  }
}
