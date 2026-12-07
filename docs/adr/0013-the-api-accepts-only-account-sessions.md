# ADR 0013: The API accepts only account sessions

- Status: accepted
- Date: 2026-12-03

## Context

When people moved to Airkino's own accounts ([ADR 0009](0009-own-accounts-on-better-auth.md)), `/api` still accepted DPoP access tokens from an outside authorization server for Agents, matched to an account by the issuer and subject it stored. Only accounts from the external-OIDC era carry an issuer and subject, and nothing links a newer account to an Agent identity, so on a new instance no account could be reached by a token.

## Decision

1. **`/api` authenticates a person by their account session alone, and accepts no token from an outside authorization server.** No route a person calls reads an `Authorization` header, and nothing validates an outside token or publishes resource metadata for one; a request without a session gets `401 authentication-required` with no challenge. [rule: airkino/api-reads-no-authorization] [rule: airkino/no-agent-tokens]
2. **The OpenAPI contract has one security scheme for people, `accountSession`.** The other schemes authenticate download nodes: `nodeDpop`, `agentBearer` and the task-scoped `uploadBearer`. [rule: airkino/openapi-schemes-for-people-and-nodes]

## Consequences

- Agents that called `/api` with outside tokens are refused. Bringing them back needs a way to link an account to an Agent identity, decided in a new ADR.
