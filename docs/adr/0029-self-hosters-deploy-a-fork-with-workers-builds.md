# ADR 0029: Self-hosters deploy a fork of the repository with Workers Builds

- Status: accepted
- Date: 2026-12-08

## Context

Airtrove is self-hosted on the owner's own Cloudflare account, and an instance has to keep taking new versions after its first deploy. Three ways were weighed.

The Deploy to Cloudflare button provisions resources and connects Workers Builds in one click, but it clones the repository into the user's account instead of forking it. The clone has no upstream, so it cannot take a new version without a sync workflow we would maintain in every copy, and that workflow cannot update itself because the default `GITHUB_TOKEN` may not push changes to `.github/workflows/`. A workflow of our own that deploys with the user's API token is the same maintenance with a secret added. A fork imported into Workers Builds keeps GitHub's Sync fork, and Workers Builds redeploys on the push that a sync makes, so updating is one click and Cloudflare runs the build.

A fork deploys with the repository's `wrangler.toml` as it is, so the file cannot name the account it was written for.

## Decision

1. **A self-hoster forks the repository and imports the fork into Workers Builds, which deploys it with `pnpm run deploy`; a new version arrives by Sync fork.** No workflow of ours deploys the Worker. [rule: app/no-deploy-workflow]
2. **`wrangler.toml` names each resource and carries no account's ids or addresses.** The D1 database is found by `database_name` and the site origin comes from Admin › Instance. [rule: app/wrangler-config-has-no-account-ids]
3. **`pnpm run deploy` creates a database, bucket or queue the account lacks before it applies migrations**, so a fork's first deploy needs no resource made by hand. [rule: app/deploy-creates-missing-resources]

## Consequences

- The fork count shows how many people self-host, and a self-hoster's fork can open a pull request upstream.
- The default Workers Builds API token has no D1 or Queues permission, so a self-hoster adds both to it once; the deploy says so when it fails for that reason.
- Our own instance resolves its database by the same name, and its site origin must be saved in Admin › Instance before a deploy drops `PUBLIC_APP_ORIGIN` from `wrangler.toml`.
- Changing `.github/workflows/` costs a fork nothing, because no workflow of ours is needed there.
