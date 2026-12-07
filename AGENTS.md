# Project Notes

## Local Verification

- `pnpm test:e2e` builds the app and gives each Playwright worker an instance of its own (`e2e/support/stack.ts`): the built Worker on an empty D1 and its own ports. The worker creates the administrator through the API, and every spec starts signed in as it, except `e2e/auth.spec.ts`, which takes a fresh instance to walk first-run setup.
- For interactive local checks, a fresh `pnpm dev` store opens on the create-administrator screen; add members from Admin › Users.

## Handbook

Types: cf-workers, docker-service
Stage: development
Facts: production https://airkino.tftt.cc; Worker `airkino` (id 85d97612e7c04d89be021cb9598f5a1e); deployed by Cloudflare Workers Builds on merge to main (reconnected to bonaysoft/airkino on 2026-12-01); every dependency, `@tftt/airfin-core` included, comes from the public npm registry, so neither builds nor CI need a registry token; D1 database `airkino` (221ab573-6376-4dbb-aa01-cc137be9c153), the D1 from before the rename is kept as a frozen copy; R2 bucket `airkino-stream-buffer` with a 1-day expiry rule; accounts are Airkino's own (Better Auth; every secret is derived from the instance secret, `AIRKINO_SECRET` or the one kept in D1 `site_settings` under `instance_secret`); mail goes through the Cloudflare Email Service binding `EMAIL`; Workers Builds has no build command and runs `pnpm run deploy`, which builds, applies pending D1 migrations, then deploys the Worker
Preview: none; acceptance runs on the local e2e stack
Exceptions: project@6 "Sign-in is OIDC" and frontend@2 "Sign-in is delegated to the OIDC provider": Airkino moves to its own accounts on Better Auth (email and password, passkeys, admin-created members), because a self-hosted media library for one household should not require an external identity provider (Saltbo, 2026-12-02; IA decision D11, task R2). cf-workers@5 "Every project of this type has a preview for each PR" and "Preview data is shared", and verification@10 "A project that can have a preview environment has one": Airkino has no preview environment and no preview D1, because the local e2e stack runs the whole Worker on real D1 and is where a change is proved (Saltbo, 2026-12-07).
