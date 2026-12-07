# ADR 0013: The API accepts only account sessions

- Status: accepted
- Date: 2026-12-03
- Supersedes: in [ADR 0001](0001-external-oidc-and-resource-api.md), the Resource Server for Agents: DPoP access tokens, the scope catalog and the protected resource metadata; in [ADR 0009](0009-own-accounts-on-better-auth.md), decision 4

## Context

ADR 0009 moved people to Airkino's own accounts and kept Agents on ADR 0001's model: `/api` accepted DPoP access tokens from the authorization server named by `OIDC_ISSUER`, and a token acted for the account whose stored issuer and subject matched it. Only accounts from the external-OIDC era carry an issuer and subject, and nothing links a newer account to an Agent identity. On a new instance no account can be reached by a token, so the setting, the scope catalog, the metadata endpoint and the published Agent skill served no one.

## Decision

1. **`/api` authenticates a request by its account session alone.** An `Authorization` header is not read. A request without a session gets `401 authentication-required` with no `WWW-Authenticate` challenge. [rule: airkino/api-reads-no-authorization]
2. **`OIDC_ISSUER` is gone**, together with the token validation, the Agent scopes, `/.well-known/oauth-protected-resource/api` and the `use-airkino` skill published under `/.well-known/agent-skills/`. [rule: airkino/no-agent-tokens]
3. **The OpenAPI contract has one scheme for people, `accountSession`.** The download node's `nodeDpop` and `agentBearer` and the task-scoped `uploadBearer` stay, because they authenticate download nodes, not Agents. [rule: airkino/openapi-schemes-for-people-and-nodes] [rule: airkino/api-reads-no-authorization]
4. **Stored identities stay.** The `issuer`, `subject` and `identity_bound_at` columns of `users` keep their values, unread, so Agent access can be rebuilt on them without a data migration. The replay guard for node proofs stays (since ADR 0024 it is a key in `leases`). [rule: airkino/stored-identities-stay]

## Consequences

- Agents that called `/api` with Realmroot tokens are refused. Bringing them back needs a way to link an account to an Agent identity, decided in a new ADR.
- An instance configured with `OIDC_ISSUER` ignores it; the Worker secret can be deleted.
