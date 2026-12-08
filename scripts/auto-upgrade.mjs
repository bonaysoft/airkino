import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u

export function parseSemver(raw) {
  const match = SEMVER_RE.exec(String(raw ?? '').trim())
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  }
}

export function decideUpgrade({ currentVersion, targetVersion, allowMajor = false }) {
  const current = parseSemver(currentVersion)
  const target = parseSemver(targetVersion)
  if (!current || !target) {
    return { action: 'invalid', reason: `Unparseable version (current=${currentVersion}, target=${targetVersion})` }
  }

  const cmp =
    target.major - current.major || target.minor - current.minor || target.patch - current.patch
  if (cmp <= 0) {
    return { action: 'noop', reason: 'up-to-date' }
  }

  if (target.major > current.major) {
    if (!allowMajor) {
      return { action: 'skip-major', reason: 'major-upgrade-requires-opt-in' }
    }
    return { action: 'upgrade', level: 'major' }
  }

  const level = target.minor > current.minor ? 'minor' : 'patch'
  return { action: 'upgrade', level }
}

export function isWorkflowPermissionError(stderr) {
  return /refusing to allow .* create or update workflow|without `workflows` permission/iu.test(stderr)
}

function writeSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY
  if (summaryPath) {
    appendFileSync(summaryPath, `${markdown}\n`)
  }
  console.log(markdown)
}

function runGit(args, { allowFailure = false } = {}) {
  try {
    const stdout = execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { ok: true, stdout: stdout.trim(), stderr: '' }
  } catch (error) {
    const stderr = String(error?.stderr ?? error?.message ?? '').trim()
    if (allowFailure) {
      return { ok: false, stdout: String(error?.stdout ?? '').trim(), stderr }
    }
    throw new Error(`git ${args.join(' ')} failed: ${stderr}`)
  }
}

async function githubApi(path, { token, method = 'GET', body } = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'airtrove-auto-upgrade',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  const json = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`GitHub API ${method} ${path} failed (${response.status}): ${json?.message ?? text}`)
  }
  return json
}

async function ensureReminderIssue({ repo, token, title, body }) {
  if (!repo || !token) return
  try {
    const openIssues = await githubApi(`/repos/${repo}/issues?state=open&per_page=100`, { token })
    if (Array.isArray(openIssues) && openIssues.some((issue) => !issue.pull_request && issue.title === title)) {
      return
    }
    await githubApi(`/repos/${repo}/issues`, {
      token,
      method: 'POST',
      body: { title, body },
    })
  } catch (error) {
    console.warn(`Unable to open reminder issue "${title}": ${error.message}`)
  }
}

async function fetchTargetRelease({ upstreamRepo, targetVersion, token }) {
  const normalizedTarget = targetVersion?.trim()
  const endpoint = normalizedTarget
    ? `/repos/${upstreamRepo}/releases/tags/${normalizedTarget.startsWith('v') ? normalizedTarget : `v${normalizedTarget}`}`
    : `/repos/${upstreamRepo}/releases/latest`

  const release = await githubApi(endpoint, { token })
  if (!release || release.draft || (!normalizedTarget && release.prerelease)) {
    return null
  }
  return {
    tagName: String(release.tag_name),
    url: String(release.html_url),
  }
}

async function main() {
  const upstreamRepo = process.env.UPSTREAM_REPOSITORY?.trim() || 'bonaysoft/airtrove'
  const currentRepo = process.env.GITHUB_REPOSITORY?.trim() || ''
  const defaultBranch = process.env.DEFAULT_BRANCH?.trim() || 'main'
  const targetVersion = process.env.TARGET_VERSION?.trim() || ''
  const allowMajor = process.env.ALLOW_MAJOR === 'true'
  const token = process.env.GITHUB_TOKEN?.trim() || ''

  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const currentVersion = String(pkg.version ?? '0.0.0').trim()

  const release = await fetchTargetRelease({ upstreamRepo, targetVersion, token })
  if (!release) {
    writeSummary(`No eligible release found on \`${upstreamRepo}\`.`)
    return
  }

  const decision = decideUpgrade({
    currentVersion,
    targetVersion: release.tagName,
    allowMajor,
  })

  if (decision.action === 'invalid') {
    throw new Error(decision.reason)
  }

  if (decision.action === 'noop') {
    writeSummary(`Already up to date at \`v${currentVersion}\` (latest: \`${release.tagName}\`).`)
    return
  }

  if (decision.action === 'skip-major') {
    const title = `Upgrade available: ${release.tagName}`
    const body = [
      `A new major release **${release.tagName}** is available upstream (current version: \`v${currentVersion}\`).`,
      '',
      `- Release notes: ${release.url}`,
      '- Major releases may include breaking changes, so automatic upgrade skipped it.',
      '- To upgrade: review the release notes, then run **Actions → Auto Upgrade** with `allow_major` checked, or click **Sync fork** on your repository page.',
    ].join('\n')
    await ensureReminderIssue({ repo: currentRepo, token, title, body })
    writeSummary(`Skipped major upgrade \`v${currentVersion}\` → \`${release.tagName}\`. Opened reminder issue if none existed.`)
    return
  }

  const upstreamUrl = `https://github.com/${upstreamRepo}.git`
  const hasUpstream = runGit(['remote', 'get-url', 'upstream'], { allowFailure: true }).ok
  runGit(hasUpstream ? ['remote', 'set-url', 'upstream', upstreamUrl] : ['remote', 'add', 'upstream', upstreamUrl])
  runGit(['fetch', '--no-tags', 'upstream', `refs/tags/${release.tagName}:refs/tags/${release.tagName}`])

  if (runGit(['merge-base', '--is-ancestor', release.tagName, 'HEAD'], { allowFailure: true }).ok) {
    writeSummary(`Commit for \`${release.tagName}\` is already in \`${defaultBranch}\`.`)
    return
  }

  runGit(['config', 'user.name', 'github-actions[bot]'])
  runGit(['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com'])

  const ff = runGit(['merge', '--ff-only', release.tagName], { allowFailure: true })
  if (!ff.ok) {
    const merge = runGit(['merge', '--no-edit', release.tagName], { allowFailure: true })
    if (!merge.ok) {
      runGit(['merge', '--abort'], { allowFailure: true })
      const title = `Auto-upgrade conflict for ${release.tagName}`
      const body = [
        `Automatic upgrade from \`v${currentVersion}\` to **${release.tagName}** hit a merge conflict.`,
        '',
        `- Release notes: ${release.url}`,
        '- Please sync your fork manually and resolve the conflict.',
      ].join('\n')
      await ensureReminderIssue({ repo: currentRepo, token, title, body })
      throw new Error(`Merge conflict while upgrading to ${release.tagName}: ${merge.stderr}`)
    }
  }

  const push = runGit(['push', 'origin', `HEAD:${defaultBranch}`], { allowFailure: true })
  if (!push.ok) {
    if (isWorkflowPermissionError(push.stderr)) {
      const title = `Manual sync required for ${release.tagName}`
      const body = [
        `Release **${release.tagName}** updates files under \`.github/workflows/\`, which the default \`GITHUB_TOKEN\` cannot push.`,
        '',
        `- Release notes: ${release.url}`,
        '- Click **Sync fork** on your GitHub repository page to apply this release (Cloudflare Workers Builds will deploy it automatically).',
        '- Optional: add a repository secret named `UPGRADE_TOKEN` (a PAT with `repo` and `workflow` scopes) so future workflow changes sync automatically too.',
      ].join('\n')
      await ensureReminderIssue({ repo: currentRepo, token, title, body })
      writeSummary(
        `Release \`${release.tagName}\` modifies \`.github/workflows/\` and requires a one-time **Sync fork** (or \`UPGRADE_TOKEN\`).`,
      )
      return
    }
    throw new Error(`git push failed: ${push.stderr}`)
  }

  writeSummary(
    `Upgraded \`${defaultBranch}\` from \`v${currentVersion}\` to \`${release.tagName}\` (${decision.level}). Cloudflare Workers Builds will deploy the new release automatically.`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
