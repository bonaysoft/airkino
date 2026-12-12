# ADR 0029: Self-hosters deploy a fork of the repository with Workers Builds

- Status: accepted
- Date: 2026-12-08

## Context

A standalone clone loses its upstream. Deploying through a workflow in each copy would require a Cloudflare token and leave each owner maintaining the update workflow.

## Decision

Workers Builds deploys each instance from a fork that tracks upstream. The same configuration must work in every account, so it identifies resources by name and keeps account identifiers out of version control. [rule: app/no-deploy-workflow] [rule: app/wrangler-config-has-no-account-ids]

## Consequences

A fork can take upstream changes without a deployment workflow of its own. Deployment must provision missing resources in the target account and resolve the instance origin there.
