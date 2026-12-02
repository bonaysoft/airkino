# OIDC and Resource API verification inventory

This release inventory maps each new observable contract to the native runner that proves it. Stable scenario IDs come from `spec/auth.feature`; public operation IDs come from the production OpenAPI generator.

| Contract | Required profile | Executable proof |
| --- | --- | --- |
| `auth/first-run-setup`, `auth/login-redirect`, `auth/sign-in-password`, `auth/sign-in-passkey`, `auth/add-member`, `auth/session-persists`, `auth/sign-out` | critical browser journey | `e2e/auth.spec.ts` |
| `auth/setup-once`, `auth/sign-in-error-is-generic`, `auth/sign-in-lockout`, `auth/password-reset-mail`, `auth/member-blocked-until-password-changed` | API integration | `server/api-tests/identity-flow.test.ts` |
| `auth/password-reset-needs-admin`, `auth/account-security` | frontend behavior | `src/features/auth/auth-pages.test.tsx`, `src/routes/settings.test.tsx` |
| `auth/api-requires-session`, `auth/admin-only` | API integration | `server/api-tests/api.test.ts` |
| `auth/migrated-accounts` | D1 migration and API integration | `server/api-tests/account-migration.test.ts` |
| `auth/agent-needs-linked-account` | API integration | `server/api-tests/dpop-resource.test.ts` |
| Empty database migration | D1 migration | every API test via `server/api-tests/apply-migrations.ts` |
| Representative credential-era upgrade to external OIDC and every ownership edge | D1 migration | `server/api-tests/identity-migration.test.ts` |
| DPoP token/proof binding and failure matrix | protocol adapter | `server/adapters/gateways/dpop-token.test.ts` |
| DPoP replay, scope, ownership, high-risk denial, challenge headers | API integration | `server/api-tests/dpop-resource.test.ts` |
| RFC 9728 Protected Resource Metadata, complete scope catalog, DPoP capabilities, and public Worker routing | contract and API integration | `server/http/app.test.ts`, `server/http/openapi.test.ts`, `scripts/verify-quality-inventory.ts` |
| `listCatalogItems`, `listTorrents`, `getTorrent`, `listDownloaders`, `createDownload` (local and on the Airkino downloader), `getDownload` | full resource workflow | `server/api-tests/dpop-resource.test.ts` |
| leased release and connector-sync recovery, queued-job republishing after the D1-to-Queue crash window, live lease renewal, idempotent connector creation, database ownership constraints, partial-result invisibility/cleanup, monotonic health writes, and monotonic revisioned download state | real D1 concurrency | `server/api-tests/resource-concurrency.test.ts`, `server/api-tests/api.test.ts` |
| every production `/api` route, request/response/query/path/media semantics, unique operation IDs, scopes, session-only high-risk operations | contract | `server/http/openapi.test.ts`, Redocly 2.44.1 `recommended-strict` lint, and reviewed semantic signature |
| exact deployed `/api` dispatch and same-zone public authorization server compatibility | deployment configuration and live preview | `scripts/verify-quality-inventory.ts`, `wrangler.toml`, isolated Cloudflare preview |
| every Gherkin scenario/native proof pair, evidence path, skip/focus audit, and native runner result/file reconciliation | inventory | `pnpm quality:inventory`, `pnpm test:ci`, `pnpm e2e:ci` |

Native evidence on 2026-08-05: Vitest 60 files/413 tests passed and its native JSON report reconciled every file and uniquely identified assertion; unit coverage 41 files/316 tests passed at 59.80% statements. Against the exact release base, the task gate mechanically discovered 22 changed Unit-owned production files, rejected zero-denominator discoveries, enforced at least 90% changed-line coverage on each file, and covered 687/718 changed executable lines in aggregate (95.68%). Playwright Chromium 7/7 passed with retries disabled and its native JSON report reconciled every uniquely identified test/result across all three E2E files. Redocly CLI 2.44.1 `recommended-strict` validated the runtime-generated OpenAPI without warnings or errors; the complete semantic contract matched all 84 reviewed operations and all component schemas/security definitions. The quality inventory reconciled 18/18 Gherkin IDs across 63 native test files and mechanically classified every changed production TypeScript/SQL file into its required Unit, API, or Web verification profile. No test is failed, pending, skipped, focused, or flaky.

An isolated Cloudflare acceptance preview uses Worker `airkino-oidc-preview`, a dedicated D1 database, and a dedicated Queue rather than production state. All 27 migrations applied cleanly to the empty preview database. The exact `https://airkino-oidc-preview.saltbo.workers.dev/api` Resource Server URL returns canonical discovery metadata and an RFC 8631 `service-desc` Link; its linked OpenAPI contains all 81 reviewed operations and only the six documented Agent scopes.

Promotion requires a fresh provider-issued, least-privilege DPoP token against the isolated preview and successful completion of the workflow in `docs/resource-server.md`. The Draft remains blocked from release until that external acceptance evidence is recorded.

Current contract migration and local acceptance: `docs/api-2026-10-15.md`.
Historical preview evidence above predates contract release 2.0 and does not
constitute deployment acceptance for the renamed operations or new scopes.
