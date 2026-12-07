const SOURCE = /^(server|shared)\/.+\.ts$/
const REACHED_ONLY_BY_API_TESTS =
  /\.(test|d)\.ts$|^server\/[^/]+\.ts$|^server\/(api-tests|db|durable-objects|openapi|test-support)\/|^server\/modules\/[^/]+\/(repos|http)\//

function unitOf(file) {
  return file.match(/^server\/modules\/[^/]+(?=\/)/)?.[0] ?? file.match(/^server\/[^/]+(?=\/)/)?.[0] ?? 'shared'
}

const changedLinesInScope = (process.env.MUTATE_LINES ?? '').split(',').filter((range) => {
  const file = range.split(':')[0]
  return (
    SOURCE.test(file) &&
    !REACHED_ONLY_BY_API_TESTS.test(file) &&
    (!process.env.MUTATE_UNIT || unitOf(file) === process.env.MUTATE_UNIT)
  )
})
const unitsUnderTest = process.env.MUTATE_UNIT
  ? [process.env.MUTATE_UNIT]
  : [...new Set(changedLinesInScope.map((range) => unitOf(range.split(':')[0])))]
const fullRun = !process.env.MUTATE_LINES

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
  jsonReporter: { fileName: `reports/mutation/stryker${process.env.MUTATE_UNIT ? `-${process.env.MUTATE_UNIT.replaceAll('/', '-')}` : ''}.json` },
  tempDirName: '.stryker-tmp',
  cleanTempDir: 'always',
}

const runDirectly = import.meta.url === `file://${process.argv[1]}`
if (runDirectly) console.log(JSON.stringify(unitsUnderTest))
