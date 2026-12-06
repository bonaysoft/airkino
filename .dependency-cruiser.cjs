/**
 * Architecture enforcement for the server's modules (ADR 0024, ADR 0025).
 *
 *   pnpm add -D dependency-cruiser
 *   package.json: "lint:arch": "depcruise server/ shared/ --config .dependency-cruiser.cjs"
 *   (keep the trailing slashes — bare directory names can resolve to 0 modules)
 *
 * Adjust the tsConfig fileName if the server tsconfig has a different name.
 */

/**
 * The server's modules and the modules each one uses (ADR 0025): a module imports only the modules
 * it names here, and only through their index.ts. A module it does not use it tells by publishing
 * an event. The uses form no cycle; loading this file fails when they do.
 *
 * ADR 0025's table names eleven modules, and two of them do not exist yet: shelf is still inside
 * the library, and views is still called discovery. Until they do, library stands for library and
 * shelf (shelf uses only modules the library uses, and the library itself), and discovery stands
 * for views, which uses every module.
 */
const USES = {
  platform: [],
  identity: ['platform'],
  notifications: ['platform', 'identity'],
  metadata: ['platform', 'identity'],
  storage: ['platform'],
  library: ['platform', 'identity', 'metadata', 'storage'],
  acquisition: ['platform', 'identity', 'notifications', 'metadata', 'storage', 'library'],
  requests: ['platform', 'identity', 'notifications', 'metadata', 'library', 'acquisition'],
  subscriptions: ['platform', 'identity', 'notifications', 'metadata', 'library', 'acquisition', 'requests'],
  discovery: [
    'platform',
    'identity',
    'notifications',
    'metadata',
    'storage',
    'library',
    'acquisition',
    'requests',
    'subscriptions',
  ],
}
const MODULES = Object.keys(USES)

/**
 * Imports today's code makes that ADR 0025's graph does not allow, each allowed only from the
 * files named, until the task named removes it. The list only shrinks.
 */
const EXCEPTIONS = [
  {
    // A storage scan reports its unidentified files on the notification channels. RF19 has the
    // library publish what it filed and the subscriber that knows whom to tell send it.
    from: 'library',
    to: 'notifications',
    files: ['^server/modules/library/usecases/storage-scans\\.ts$', '^server/modules/library/usecases/files\\.ts$'],
    task: 'RF19',
  },
]

assertNoCycle(USES)

function assertNoCycle(uses) {
  const done = new Set()
  const visit = (name, path) => {
    if (path.includes(name)) throw new Error(`The module uses form a cycle: ${[...path, name].join(' → ')}`)
    if (done.has(name)) return
    for (const used of uses[name]) {
      if (!(used in uses)) throw new Error(`${name} uses ${used}, which is not a module.`)
      visit(used, [...path, name])
    }
    done.add(name)
  }
  for (const name of Object.keys(uses)) visit(name, [])
}

/**
 * What may live in server/ outside a module, named one by one: the kernel every module stands on,
 * the database schema, the runtime's environment and configuration, tracing, and the Workers entry
 * (the composition, the app that mounts each module's routes, the worker, its jobs and Durable
 * Objects, the Jellyfin server it mounts, and the OpenAPI document of the whole API). Tests and
 * their helpers are exempt. Everything else is business code and belongs to a module.
 */
const OUTSIDE_MODULES = [
  '^server/kernel/',
  '^server/db/',
  '^server/observability/',
  '^server/durable-objects/',
  '^server/openapi/',
  '^server/api-tests/',
  '^server/test-support/',
  '^server/(env|config|composition|app|worker|job-handlers|background-task-actions|jellyfin|jellyfin-web-notice)\\.ts$',
  '^server/worker-configuration\\.d\\.ts$',
]

/** The Workers entry: what assembles the modules and mounts them. No module imports it. */
const ENTRY =
  '^server/(composition|app|worker|job-handlers|background-task-actions|jellyfin|jellyfin-web-notice)\\.ts$|^server/(durable-objects|openapi|api-tests|test-support)/'

/** One rule per module: it may import no module it does not use, save the named exceptions. */
const moduleUsesRules = MODULES.flatMap((name) => {
  const exceptions = EXCEPTIONS.filter((exception) => exception.from === name)
  const forbidden = MODULES.filter(
    (other) => other !== name && !USES[name].includes(other) && !exceptions.some((e) => e.to === other),
  )
  return [
    ...(forbidden.length
      ? [
          {
            name: `module-${name}-uses-only-its-modules`,
            comment: `modules/${name} may import only the modules it uses in ADR 0025's table: ${USES[name].join(', ') || 'none'}.`,
            severity: 'error',
            from: { path: `^server/modules/${name}/` },
            to: { path: `^server/modules/(${forbidden.join('|')})/` },
          },
        ]
      : []),
    ...exceptions.map((exception) => ({
      name: `module-${name}-uses-${exception.to}-until-${exception.task}`,
      comment: `ADR 0025 does not let ${name} use ${exception.to}; only the named files still do, until ${exception.task}.`,
      severity: 'error',
      from: { path: `^server/modules/${name}/`, pathNot: exception.files },
      to: { path: `^server/modules/${exception.to}/` },
    })),
  ]
})

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'modules-only-through-index',
      comment: 'The entry reaches a module only through its index.ts (wiring.ts has its own rule).',
      severity: 'error',
      from: { pathNot: '^server/modules/' },
      to: { path: '^server/modules/[^/]+/', pathNot: '^server/modules/[^/]+/(index|wiring)\\.ts$' },
    },
    {
      name: 'module-wiring-only-from-composition',
      comment:
        'wiring.ts builds a module over D1 and loads its repos. Only composition.ts and the API tests import it; index.ts must not, or every use case that imports a module loads drizzle and Better Auth.',
      severity: 'error',
      from: { pathNot: '^server/(composition\\.ts$|api-tests/)' },
      to: { path: '^server/modules/[^/]+/wiring\\.ts$' },
    },
    {
      name: 'modules-meet-only-through-index',
      comment: 'A module reaches another module only through that module\'s index.ts.',
      severity: 'error',
      from: { path: '^server/modules/([^/]+)/' },
      to: { path: '^server/modules/[^/]+/', pathNot: ['^server/modules/$1/', '^server/modules/[^/]+/index\\.ts$'] },
    },
    ...moduleUsesRules,
    {
      name: 'server-code-in-modules',
      comment:
        'Business code lives in a module (ADR 0024). Outside the modules, server/ holds only what OUTSIDE_MODULES names.',
      severity: 'error',
      from: { path: '^server/', pathNot: ['^server/modules/', ...OUTSIDE_MODULES] },
      to: {},
    },
    {
      name: 'nothing-outside-modules-is-imported',
      comment: 'A file in server/ outside the modules and OUTSIDE_MODULES is business code out of place, even when it imports nothing.',
      severity: 'error',
      from: {},
      to: { path: '^server/', pathNot: ['^server/modules/', ...OUTSIDE_MODULES] },
    },
    {
      name: 'modules-not-into-entry',
      comment: 'A module stands on the kernel and earlier modules; it never reaches the entry that assembles and mounts it.',
      severity: 'error',
      from: { path: '^server/modules/' },
      to: { path: ENTRY },
    },
    {
      name: 'discovery-keeps-no-tables',
      comment: 'discovery (views in ADR 0025) composes every module and keeps nothing of its own: no repos, no schema, no drizzle.',
      severity: 'error',
      from: { path: '^server/modules/discovery/' },
      to: { path: '^server/db/|^server/modules/discovery/repos/|node_modules/drizzle-orm' },
    },
    {
      name: 'kernel-is-below-everything',
      comment: 'kernel/ is what every module stands on; it imports only itself, the environment, tracing and shared/.',
      severity: 'error',
      from: { path: '^server/kernel/' },
      to: { path: '^server/', pathNot: '^server/kernel/|^server/(env|config)\\.ts$|^server/observability/' },
    },
    {
      name: 'kernel-domain-stays-pure',
      comment: 'kernel/domain/ holds the pure rules several modules share; it imports only itself and shared/.',
      severity: 'error',
      from: { path: '^server/kernel/domain/' },
      to: { pathNot: '^server/kernel/domain/|^shared' },
    },
    {
      name: 'module-domain-stays-pure',
      comment: 'A module\'s domain/ imports only its own domain, the kernel\'s and shared/. No frameworks, no I/O.',
      severity: 'error',
      from: { path: '^server/modules/([^/]+)/domain/' },
      to: { pathNot: '^server/modules/$1/domain/|^server/kernel/domain/|^shared' },
    },
    {
      name: 'module-usecases-no-infrastructure',
      comment:
        'A module\'s usecases/ work over its ports; they never reach its repos, its gateways and providers, its routes or the database.',
      severity: 'error',
      from: { path: '^server/modules/[^/]+/usecases/' },
      to: {
        path: '^server/modules/[^/]+/(repos|gateways|providers|http)/|^server/db/|node_modules/(hono|drizzle-orm|zod)',
      },
    },
    {
      name: 'module-repos-not-into-delivery',
      comment: 'A module\'s repos/, gateways/ and providers/ implement its ports; they never know about its routes.',
      severity: 'error',
      from: { path: '^server/modules/[^/]+/(repos|gateways|providers)/' },
      to: { path: '^server/modules/[^/]+/http/' },
    },
    {
      name: 'module-http-not-into-repos',
      comment: 'A module\'s routes get their dependencies from context; they never construct repositories or gateways.',
      severity: 'error',
      from: { path: '^server/modules/[^/]+/http/' },
      to: { path: '^server/modules/[^/]+/(repos|gateways|providers)/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'netease-platform-is-isolated',
      comment: 'A music platform may not import another platform or the platform registry.',
      severity: 'error',
      from: { path: '^server/modules/acquisition/providers/music-platforms/netease' },
      to: { path: '^server/modules/acquisition/providers/music-platforms/(?!netease(?:/|$))' },
    },
    {
      name: 'netease-platform-ui-is-isolated',
      comment: 'A music platform UI may not import another platform UI or the platform UI registry.',
      severity: 'error',
      from: { path: '^src/features/music-platforms/netease' },
      to: { path: '^src/features/music-platforms/(?!netease(?:/|$))' },
    },
    {
      name: 'drizzle-only-in-repos',
      comment: 'Persistence is confined to a module\'s repos/ and db/.',
      severity: 'error',
      from: { path: '^server', pathNot: '^server/db|^server/modules/[^/]+/repos/' },
      to: { path: 'node_modules/drizzle-orm|^server/db/schema' },
    },
    {
      name: 'shared-is-a-leaf',
      comment: 'shared/ is the contract; it imports nothing from server/ or src/.',
      severity: 'error',
      from: { path: '^shared' },
      to: { path: '^server|^src' },
    },
    {
      name: 'frontend-not-into-server',
      comment: 'The SPA talks to the server over HTTP only.',
      severity: 'error',
      from: { path: '^src' },
      to: { path: '^server' },
    },
    {
      name: 'server-not-into-frontend',
      comment: 'The server never reaches into the SPA; the two halves meet only through shared/.',
      severity: 'error',
      from: { path: '^server' },
      to: { path: '^src' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Tests are exempt; so is generated code (openapi-ts clients etc.).
    exclude: { path: ['\\.(test|spec)\\.[jt]sx?$', '\\.gen\\.[jt]s$'] },
    tsConfig: { fileName: 'tsconfig.depcruise.json' },
    tsPreCompilationDeps: true,
  },
}
