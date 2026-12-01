# Project Notes

## Local OIDC Verification

- For automated browser verification, use the protocol-faithful fake OIDC provider started by `pnpm e2e`.
- For interactive local verification, configure an external OIDC client and exact administrator `issuer|subject` in `.dev.vars`. Airkino has no local account credentials or self-service registration.

## Handbook

Types: cf-workers, docker-service
Stage: live
Facts: production https://zme.tftt.cc; Worker `zme` deployed by Cloudflare Workers Builds on merge to main; D1 database `zme` (be751858-3f8f-4783-aee6-db2cfe33fb31); identity provider Realmroot (https://id.realmroot.dev); D1 migrations are not applied by the deployment, run `pnpm db:migrate:remote` after merging a change that adds one
Preview: Workers Builds uploads a preview version per PR, but it cannot sign in (OIDC callback is fixed to the production origin and there is no preview D1), so acceptance runs on the local e2e stack; tracked in issue #35
Exceptions: none
