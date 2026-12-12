import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

function readAttempt(attempt) {
  const { GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env
  const path = `repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${attempt}`
  const api = (...args) =>
    JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 ** 2 }))
  const { run_started_at } = api(path)
  const pages = api(`${path}/jobs?per_page=100`, '--paginate', '--slurp')
  return { run_started_at, jobs: pages.flatMap((page) => page.jobs) }
}

function suiteStep(step) {
  return (
    step.started_at &&
    step.completed_at &&
    step.name !== 'Set up job' &&
    step.name !== 'Complete job' &&
    !step.name.startsWith('Post ')
  )
}

function span(steps) {
  const first = Math.min(...steps.map((step) => Date.parse(step.started_at)))
  const last = Math.max(...steps.map((step) => Date.parse(step.completed_at)))
  const seconds = (last - first) / 1000
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error('No valid suite timing')
  return seconds
}

export function measureSuite(attempt, read = readAttempt) {
  for (; attempt >= 1; attempt--) {
    const { run_started_at, jobs } = read(attempt)
    const start = Date.parse(run_started_at)
    if (!Number.isFinite(start)) throw new Error(`Missing start time for attempt ${attempt}`)
    const work = jobs.filter(
      (job) => job.name !== 'budget' && job.conclusion !== 'skipped' && Date.parse(job.started_at) >= start,
    )
    if (!work.length) continue

    const timings = work
      .map(({ name, steps }) => ({ name, steps: steps.filter(suiteStep) }))
      .filter((job) => job.steps.length)
    return {
      attempt,
      seconds: span(timings.flatMap((job) => job.steps)),
      jobs: timings.map(({ name, steps }) => ({ name, seconds: span(steps) })),
    }
  }
  throw new Error('No suite jobs found in this workflow run')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { attempt, seconds, jobs } = measureSuite(Number(process.env.GITHUB_RUN_ATTEMPT))
  const budget = Number(process.env.BUDGET_SECONDS)
  if (!(budget > 0)) throw new Error('Missing CI budget')
  console.log(`Measuring suite work from attempt ${attempt}`)
  for (const job of jobs) console.log(`${job.name}: ${job.seconds}s`)
  console.log(`CI took ${seconds}s (budget ${budget}s)`)
  if (seconds > budget) {
    console.error(`::error::CI took ${seconds}s, over the ${budget}s budget. Parallelize, cache, or move tests to a cheaper layer.`)
    process.exitCode = 1
  }
}
