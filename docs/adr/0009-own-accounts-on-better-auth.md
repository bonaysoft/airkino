# ADR 0009: Airkino owns its accounts, on Better Auth

- Status: accepted; decision 4 superseded by [ADR 0013](0013-the-api-accepts-only-account-sessions.md)
- Date: 2026-12-02
- Supersedes: [ADR 0001](0001-external-oidc-and-resource-api.md), its browser sign-in through an external OIDC provider and its rule that Airkino never holds accounts or passwords. ADR 0001's Resource Server stayed in force until [ADR 0013](0013-the-api-accepts-only-account-sessions.md).

## Context

ADR 0001 made the external OIDC provider the only way a person signs in, so an instance could not exist without one. Airkino is now a product a self-hoster installs for family and friends ([PRODUCT.md](../../PRODUCT.md)): requiring them to run or register with an identity provider first is the largest obstacle to a first start, and the members they invite have no account there. The redesign therefore gives Airkino its own accounts (gap G24, decision D11 in the [information architecture](../redesign/information-architecture.md)).

## Decision

1. **People sign in to accounts the instance holds**, built on Better Auth with its D1 adapter: an email and password, or a passkey. Sessions are Better Auth's, in a `Secure`, `HttpOnly`, `SameSite=Lax` cookie bound to `PUBLIC_APP_ORIGIN`.
2. **Nobody registers themselves.** The first visitor of an instance with no users creates the administrator. The administrator adds every other member with an initial password that the member must replace at the first sign-in. Pro can also invite a member by email.
3. **Sign-in does not say which half was wrong**, and five failures in a row for one email refuse that email for five minutes. A forgotten password is reset by a mailed link valid for 30 minutes when mail is configured; otherwise the administrator sets a new initial password.
4. **Agents keep ADR 0001's model unchanged.** `/api` accepts only DPoP access tokens from the authorization server named by `OIDC_ISSUER`, and a token acts for the account whose `(issuer, subject)` it carries. Agent access never uses a password or a session.
5. **An OIDC-era instance migrates in place.** User IDs, roles and every owned record are kept, so Jellyfin app passwords, Stremio addon links and Agent links keep working. `oidc_email` becomes the lowercased, unique `email`; OIDC sessions and login transactions are dropped, which signs everyone out once; the operator then issues each existing user an initial password. The procedure is in [Accounts](../accounts.md).

## Consequences

- An instance starts with no external dependency for people; `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_ADMIN_SUBJECTS` and the legacy binding variables are gone, and `BETTER_AUTH_SECRET` is required.
- Airkino now stores password hashes and passkey credentials and owns their threats: credential stuffing (the lockout), account enumeration (the uniform error), and session theft (HttpOnly cookies, session listing and sign-out of other devices, sessions revoked on a password change).
- Two emails differing only in case cannot coexist; the migration stops on them until one is renamed.
- Linking a new account to an Agent identity, and administrator impersonation, are not part of this decision.
- Production was migrated on 2026-12-02 from a D1 export taken just before; rolling back means the previous Worker plus that export, losing accounts and passwords created since.
