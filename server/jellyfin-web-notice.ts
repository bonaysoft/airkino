/**
 * The page at `/jellyfin/web/`. A Jellyfin server serves its web client there, and clients that
 * are only a shell around that web client open it after they connect. Jellyfin Desktop is sent on
 * to Airkino itself, whose web player plays through Jellyfin Desktop's mpv. Anywhere else the page
 * says Airkino has no Jellyfin web client and names the clients that work.
 */

const COPY = {
  zh: {
    lang: 'zh-CN',
    title: '这里没有 Jellyfin 网页版',
    lead: 'Airkino 内置的 Jellyfin 服务器只给播放器 App 用，不提供 Jellyfin 网页版。',
    unsupported:
      'Jellyfin 网页版、Jellyfin Media Player 和 Jellyfin 官方手机 App 打开的都是服务器自带的网页版，所以用不了。Jellyfin Desktop 会直接打开 Airkino。',
    supportedTitle: '可以用这些 App',
    steps: '服务器地址填 {{server}}，用户名填你的 Airkino 用户名，密码填在 Airkino 设置里创建的应用密码。',
    back: '回到 Airkino',
  },
  en: {
    lang: 'en',
    title: 'There is no Jellyfin web app here',
    lead: 'The Jellyfin server built into Airkino is for player apps only. It does not serve the Jellyfin web app.',
    unsupported:
      'Jellyfin Web, Jellyfin Media Player and the official Jellyfin phone apps all open the web app a server serves, so they cannot be used here. Jellyfin Desktop opens Airkino itself.',
    supportedTitle: 'Use one of these apps',
    steps:
      'Enter {{server}} as the server, your Airkino username, and an app password created in Airkino settings as the password.',
    back: 'Back to Airkino',
  },
}

const SUPPORTED_CLIENTS = [
  'Infuse',
  'VidHub',
  'SenPlayer',
  'Swiftfin',
  'Findroid',
  'Jellyfin for Android TV',
  'Jellyfin Desktop',
]

export function jellyfinWebNotice(request: Request, serverAddress: string): Response {
  const url = new URL(request.url)
  const copy = /^zh\b/iu.test(request.headers.get('accept-language') ?? '') ? COPY.zh : COPY.en
  const server = `<code>${escapeHtml(serverAddress)}</code>`
  const html = `<!doctype html>
<html lang="${copy.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(copy.title)} · Airkino</title>
<script>if (typeof window.NativeShell === 'object') location.replace(${JSON.stringify(`${url.origin}/`)})</script>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0c0b0a; color: #f3efe9;
    font: 500 15px/1.5 "Hanken Grotesk", "PingFang SC", "Noto Sans SC", system-ui, sans-serif; }
  main { max-width: 520px; padding: 24px 16px; }
  h1 { font-size: 20px; font-weight: 700; line-height: 1.3; letter-spacing: -0.01em; margin: 0 0 16px; }
  p { color: #b9b2a8; margin: 0 0 16px; }
  h2 { font-size: 13px; font-weight: 600; color: #8b847b; margin: 24px 0 8px; }
  ul { margin: 0 0 16px; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 8px; }
  li { background: rgba(243,239,233,0.08); border-radius: 8px; padding: 4px 10px; }
  code { color: #f3efe9; word-break: break-all; }
  a { color: #f3efe9; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(copy.title)}</h1>
  <p>${escapeHtml(copy.lead)}</p>
  <p>${escapeHtml(copy.unsupported)}</p>
  <h2>${escapeHtml(copy.supportedTitle)}</h2>
  <ul>${SUPPORTED_CLIENTS.map((name) => `<li>${escapeHtml(name)}</li>`).join('')}</ul>
  <p>${escapeHtml(copy.steps).replace('{{server}}', server)}</p>
  <p><a href="${escapeHtml(url.origin)}/">${escapeHtml(copy.back)}</a></p>
</main>
</body>
</html>`
  return new Response(request.method === 'HEAD' ? null : html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', vary: 'accept-language' },
  })
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (char) => `&#${char.charCodeAt(0)};`)
}
