const SOURCE = /^(server|shared)\/.+\.ts$/
const REACHED_ONLY_BY_API_TESTS =
  /\.(test|d)\.ts$|^server\/[^/]+\.ts$|^server\/(api-tests|db|durable-objects|openapi|test-support)\/|^server\/modules\/[^/]+\/(repos|http)\//

export function unitOf(file) {
  return file.match(/^server\/modules\/[^/]+(?=\/)/)?.[0] ?? file.match(/^server\/[^/]+(?=\/)/)?.[0] ?? 'shared'
}

export const changedLinesInScope = (process.env.MUTATE_LINES ?? '').split(',').filter((range) => {
  const file = range.split(':')[0]
  return (
    SOURCE.test(file) &&
    !REACHED_ONLY_BY_API_TESTS.test(file) &&
    (!process.env.MUTATE_UNIT || unitOf(file) === process.env.MUTATE_UNIT)
  )
})
if (process.env.MUTATE_SHARD && !changedLinesInScope.length) throw new Error('Empty mutation shard')
const unitsUnderTest = process.env.MUTATE_UNIT
  ? [process.env.MUTATE_UNIT]
  : [...new Set(changedLinesInScope.map((range) => unitOf(range.split(':')[0])))]
const fullRun = !process.env.MUTATE_LINES
const reportUnit = process.env.MUTATE_UNIT?.replaceAll('/', '-')
const reportName = ['stryker', reportUnit, process.env.MUTATE_SHARD].filter(Boolean).join('-')

export default {
  plugins: ['@stryker-mutator/vitest-runner'],
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.mutation.config.ts' },
  mutate: fullRun
    ? [
        `${unitsUnderTest[0] ?? '{server,shared}'}/**/*.ts`,
        '!**/*.{test,d}.ts',
        '!server/*.ts',
        '!server/{api-tests,db,durable-objects,openapi,test-support}/**',
        '!server/modules/*/{repos,http}/**',
      ]
    : changedLinesInScope,
  testFiles: unitsUnderTest.map((unit) => `${unit}/**/*.test.ts`),
  coverageAnalysis: 'perTest',
  disableBail: fullRun,
  allowEmpty: !fullRun,
  ignoreStatic: !fullRun,
  timeoutFactor: 3,
  reporters: ['json', 'clear-text', 'progress'],
  jsonReporter: { fileName: `reports/mutation/${reportName}.json` },
  tempDirName: '.stryker-tmp',
  cleanTempDir: 'always',
}
