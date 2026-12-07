export type ZpanAuthorizationResult = { endpoint: string; authorization: string }

interface ZpanAuthorizationMessage {
  type: 'airkino:zpan-authorization'
  endpoint?: string
  authorization?: string
  error?: string
}

const ZPAN_AUTHORIZATION_CHANNEL = 'airkino-zpan-authorization'

export class ZpanAuthorizationCancelled extends Error {
  constructor() {
    super('The ZPan authorization window was closed.')
    this.name = 'ZpanAuthorizationCancelled'
  }
}

export function authorizeZpan(endpoint: string): Promise<ZpanAuthorizationResult> {
  const url = `/api/storages/zpan/authorize?${new URLSearchParams({ endpoint }).toString()}`
  const popup = window.open(url, 'airkino-zpan-authorization', 'popup,width=520,height=720')
  if (!popup) return Promise.reject(new Error('The browser blocked the ZPan authorization window.'))

  return new Promise((resolve, reject) => {
    let settled = false
    const closedPoll = window.setInterval(() => {
      if (!popup.closed) return
      window.clearInterval(closedPoll)
      window.setTimeout(() => {
        if (settled) return
        cleanup()
        reject(new ZpanAuthorizationCancelled())
      }, 1500)
    }, 500)

    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(ZPAN_AUTHORIZATION_CHANNEL)
    channel?.addEventListener('message', (event) => settle(event.data))

    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== popup) return
      settle(event.data)
    }

    function settle(data: unknown) {
      const message = data as ZpanAuthorizationMessage | null
      if (settled || message?.type !== 'airkino:zpan-authorization') return
      settled = true
      cleanup()
      if (message.authorization && message.endpoint) {
        resolve({ endpoint: message.endpoint, authorization: message.authorization })
      } else {
        reject(new Error(message.error || 'The ZPan authorization could not be completed.'))
      }
    }

    function cleanup() {
      settled = true
      window.clearInterval(closedPoll)
      window.removeEventListener('message', onMessage)
      channel?.close()
    }

    window.addEventListener('message', onMessage)
  })
}
