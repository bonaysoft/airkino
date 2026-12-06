/**
 * Architecture enforcement for the hono-cf-clean-arch layout.
 * Copy to repo root as `.dependency-cruiser.cjs`.
 *
 *   pnpm add -D dependency-cruiser
 *   package.json: "lint:arch": "depcruise server/ shared/ --config .dependency-cruiser.cjs"
 *   (keep the trailing slashes — bare directory names can resolve to 0 modules)
 *
 * Adjust the tsConfig fileName if the server tsconfig has a different name.
 */

/**
 * The server's modules (ADR 0024), in the order they may depend on each other: a module imports
 * only the modules before it in this list, and only through their index.ts. notifications comes
 * right after identity because downloads, requests, storage scans and subscription checks all
 * send notifications, and it needs only the settings and the members. The edition rules and the
 * license sync are in platform; what they count and the hosted downloader are passed in.
 */
const MODULES = [
  'platform',
  'identity',
  'notifications',
  'metadata',
  'storage',
  'library',
  'acquisition',
  'requests',
  'subscriptions',
  'discovery',
]

/** One rule per module: it may not import itself-or-later modules' siblings. */
const moduleDirectionRules = MODULES.slice(0, -1).map((name, index) => ({
  name: `module-${name}-depends-only-on-earlier-modules`,
  comment: `modules/${name} may import only the modules before it in the ADR 0024 table.`,
  severity: 'error',
  from: { path: `^server/modules/${name}/` },
  to: { path: `^server/modules/(${MODULES.slice(index + 1).join('|')})/` },
}))

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'modules-only-through-index',
      comment: 'Code outside a module reaches it only through its index.ts (wiring.ts has its own rule).',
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
    ...moduleDirectionRules,
    {
      name: 'modules-not-into-legacy-layers',
      comment:
        'A module stands on the kernel, the shared domain and earlier modules; it never reaches back into the layers still being cut up.',
      severity: 'error',
      from: { path: '^server/modules/' },
      to: { path: '^server/(usecases|adapters|http|background-task-actions|job-handlers)(/|\\.)|^server/(composition|app|worker)\\.ts$' },
    },
    {
      name: 'kernel-is-below-everything',
      comment: 'kernel/ is what every module and layer stands on; it imports only itself, domain/ and shared/.',
      severity: 'error',
      from: { path: '^server/kernel/' },
      to: { path: '^server/', pathNot: '^server/(kernel|domain)/|^server/(env|config)\\.ts$|^server/observability/' },
    },
    {
      name: 'module-domain-stays-pure',
      comment: 'A module\'s domain/ imports only domain code and shared/. No frameworks, no I/O.',
      severity: 'error',
      from: { path: '^server/modules/([^/]+)/domain/' },
      to: { pathNot: '^server/modules/$1/domain/|^server/domain/|^shared' },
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
      name: 'domain-stays-pure',
      comment: 'domain/ may only import domain/ and shared/. No frameworks, no I/O.',
      severity: 'error',
      from: { path: '^server/domain' },
      to: { pathNot: '^server/domain|^shared' },
    },
    {
      name: 'usecases-no-infrastructure',
      comment: 'usecases/ must not reach outward to adapters, http, db, or composition.',
      severity: 'error',
      from: { path: '^server/usecases' },
      to: { path: '^server/(adapters|http|db)|^server/composition' },
    },
    {
      name: 'usecases-no-framework-packages',
      comment: 'usecases/ must not import delivery or persistence frameworks.',
      severity: 'error',
      from: { path: '^server/usecases' },
      to: { path: 'node_modules/(hono|drizzle-orm|zod)' },
    },
    {
      name: 'adapters-not-into-delivery',
      comment: 'adapters/ implement ports; they never know about http/ or composition.',
      severity: 'error',
      from: { path: '^server/adapters' },
      to: { path: '^server/(http|composition)' },
    },
    {
      name: 'netease-platform-is-isolated',
      comment: 'A music platform may not import another platform or the platform registry.',
      severity: 'error',
      from: { path: '^server/adapters/music-platforms/netease' },
      to: { path: '^server/adapters/music-platforms/(?!netease(?:/|$))' },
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
      comment: 'Persistence is confined to adapters/repos/, a module\'s repos/ and db/.',
      severity: 'error',
      from: { path: '^server', pathNot: '^server/(adapters/repos|db)|^server/modules/[^/]+/repos/' },
      to: { path: 'node_modules/drizzle-orm|^server/db/schema' },
    },
    {
      name: 'http-not-into-adapters',
      comment: 'http/ gets dependencies from context, never constructs adapters.',
      severity: 'error',
      from: { path: '^server/http' },
      to: { path: '^server/adapters' },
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
