import { LIVE_HUB_NAME } from '@server/durable-objects/live-hub'
import type { LiveEventsGateway } from '@server/usecases/ports'

export function createLiveHubGateway(namespace: DurableObjectNamespace): LiveEventsGateway {
  return {
    async publish(event, audience) {
      const stub = namespace.get(namespace.idFromName(LIVE_HUB_NAME))
      const response = await stub.fetch('https://live-hub.internal/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, audience }),
      })
      if (!response.ok) throw new Error(`LiveHub publish failed with HTTP ${response.status}.`)
      return (await response.json()) as { listeners: number }
    },
  }
}
