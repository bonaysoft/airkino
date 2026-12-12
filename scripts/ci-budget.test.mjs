import assert from 'node:assert/strict'
import { test } from 'node:test'
import { measureSuite } from './ci-budget.mjs'

const time = (seconds) => new Date(seconds * 1000).toISOString()
const step = (name, start, end) => ({ name, started_at: time(start), completed_at: time(end) })
const job = (name, start, end) => ({ ...step(name, start, end), steps: [step('Run', start, end)] })

test('the first run counts dependency waits but excludes runner setup, teardown and budget', () => {
  const build = job('build', 0, 250)
  build.steps = [step('Set up job', 0, 10), step('Build', 10, 30), step('Post Build', 30, 250)]
  const test = job('test', 50, 220)
  test.steps.push(step('Complete job', 220, 260))
  const jobs = [build, test, job('budget', 270, 280), { ...job('skipped', 0, 300), conclusion: 'skipped' }]
  assert.equal(measureSuite(1, () => ({ run_started_at: time(0), jobs })).seconds, 210)
})

test('a partial rerun excludes retained jobs even when GitHub relabels every job with this attempt', () => {
  const jobs = [job('static', 0, 90), job('shard', 484, 594), job('inventory', 603, 633)]
  const result = measureSuite(5, () => ({
    run_started_at: time(484),
    jobs: jobs.map((job) => ({ ...job, run_attempt: 5 })),
  }))
  assert.deepEqual(result, {
    attempt: 5,
    seconds: 149,
    jobs: [{ name: 'shard', seconds: 110 }, { name: 'inventory', seconds: 30 }],
  })
})

test('budget-only retries preserve the most recent real overrun', () => {
  const read = (attempt) => ({
    run_started_at: time(attempt * 300),
    jobs: [job('static', 300, 310), job('shard', 601, 812), job('budget', attempt * 300 + 220, attempt * 300 + 225)],
  })
  const result = measureSuite(4, read)
  assert.equal(result.attempt, 2)
  assert.equal(result.seconds, 211)
})

test('missing timing evidence cannot pass as a zero-second suite', () => {
  assert.throws(() => measureSuite(1, () => ({ run_started_at: time(0), jobs: [job('budget', 10, 20)] })), /No suite jobs/)
  assert.throws(() => measureSuite(1, () => ({ jobs: [job('test', 0, 5)] })), /Missing start time/)
})
