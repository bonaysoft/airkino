# ADR 0009: Airkino owns its accounts, on Better Auth, and the API accepts only their sessions

- Status: accepted
- Date: 2026-12-02

## Context

People signed in only through an external OIDC provider, so an instance could not exist without one. Airkino is a product a self-hoster installs for family and friends ([PRODUCT.md](../../PRODUCT.md)): requiring them to run or register with an identity provider first is the largest obstacle to a first start, and the members they invite have no account there.

`/api` also accepted access tokens from an outside authorization server, matched to an account by the issuer and subject it stored. Only accounts from the external-OIDC era carry those, so on an instance of its own accounts no account could be reached by such a token.

## Decision

1. **People sign in to accounts the instance holds**, built on Better Auth with its D1 adapter: an email and password, or a passkey, with Better Auth's sessions in an `HttpOnly` cookie. [rule: airkino/accounts-on-better-auth]
2. **`/api` authenticates a person by their account session alone, and accepts no token from an outside authorization server.** No route a person calls reads an `Authorization` header, and nothing validates an outside token or publishes resource metadata for one. [rule: airkino/api-reads-no-authorization] [rule: airkino/no-agent-tokens]
3. **The OpenAPI contract has one security scheme for people, `accountSession`.** The other schemes authenticate download nodes. [rule: airkino/openapi-schemes-for-people-and-nodes]

## Consequences

- An instance starts with no external dependency for people.
- Airkino stores password hashes and passkey credentials and owns their threats: credential stuffing, account enumeration and session theft.
- A client that is not a person's browser, such as an Agent, cannot call `/api` until an account can be linked to its identity, which a new ADR decides.
