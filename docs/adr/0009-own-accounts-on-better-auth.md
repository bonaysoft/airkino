# ADR 0009: Airkino owns its accounts, on Better Auth

- Status: accepted
- Date: 2026-12-02

## Context

People signed in only through an external OIDC provider, so an instance could not exist without one. Airkino is a product a self-hoster installs for family and friends ([PRODUCT.md](../../PRODUCT.md)): requiring them to run or register with an identity provider first is the largest obstacle to a first start, and the members they invite have no account there.

## Decision

1. **People sign in to accounts the instance holds**, built on Better Auth with its D1 adapter: an email and password, or a passkey, with Better Auth's sessions in an `HttpOnly` cookie. [rule: airkino/accounts-on-better-auth]
2. **Nobody registers themselves.** The first visitor of an empty instance creates the administrator, and the administrator adds every other member. [rule: airkino/no-self-registration]

## Consequences

- An instance starts with no external dependency for people.
- Airkino stores password hashes and passkey credentials and owns their threats: credential stuffing, account enumeration and session theft.
- Instances from the external-OIDC era were migrated in place, keeping user IDs and every owned record; the procedure is in [Accounts](../accounts.md).
