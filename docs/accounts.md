# Accounts

People sign in to Airkino's own accounts, built on [Better Auth](https://better-auth.com): an email and password, or a passkey. There is no self-registration. The first visitor of a fresh instance creates its administrator, and the administrator adds everyone else from Admin › Users with an initial password the member replaces at their first sign-in. The product behavior is specified in [`spec/auth.feature`](../spec/auth.feature).

Agents do not use these accounts. They call `/api` with DPoP access tokens from the external authorization server (Realmroot) described in the [Resource Server guide](resource-server.md); a token acts for the account linked to its issuer and subject.

## Configuration

| Variable | Meaning |
| --- | --- |
| `PUBLIC_APP_ORIGIN` | Optional. Exact public origin, with no path. It is the cookie and passkey origin, and the passkey relying-party ID is its host name. Unset, it is the origin saved in Admin › Instance, which the first request sets until an administrator changes it. |
| `AIRKINO_SECRET` | Optional. The instance secret, at least 32 characters, that the session, credential and download-reference secrets are derived from. Unset, one is generated on first use and kept in D1. Changing it signs everyone out and makes stored credentials unreadable. |
| `EMAIL` binding | Cloudflare Email Service. With it and a sender address set in Admin › Instance, a forgotten password is reset through a mailed link that lasts 30 minutes. Without a sender, the reset screen tells people to ask the administrator, who sets a new initial password from Admin › Users. |
| `OIDC_ISSUER` | Optional. The authorization server whose DPoP tokens Agents present. Unset, `/api` accepts no Agent tokens. |

Keep `AIRKINO_SECRET` as a Worker secret (`wrangler secret put`).

## Sign-in rules

- A failed password sign-in answers "email or password is incorrect" whichever was wrong. After five failures in a row for one email, that email is refused for five minutes, even with the right password.
- Sessions last seven days and are listed, with the device, under Settings › Account, where the user can sign out other devices. Changing or resetting a password signs out the other sessions.
- Adding a passkey requires a session signed in within the last day.
- An account with `must_change_password` set can only choose a new password until it does; the API answers `403 password-change-required`. Accounts an administrator adds or resets get it.

## Migrating an instance from external OIDC

An instance from the external-OIDC era (ADR 0001) keeps every user ID, so every record a user owns, their Jellyfin app passwords, their Stremio addon link and their Agent tokens stay theirs. The users only lack a password, which the operator issues once after the migration.

1. Export the D1 database and keep the export as the rollback point.
2. Before deploying, optionally set `AIRKINO_SECRET` as a Worker secret; without it the instance generates one. Set the mail sender in Admin › Instance afterwards if wanted. Keep `OIDC_ISSUER` set so existing Agent tokens keep working. Remove `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_TOKEN_ENDPOINT_AUTH_METHOD`, `OIDC_ADMIN_SUBJECTS` and `OIDC_LEGACY_BINDINGS_JSON`, which nothing reads any more.
3. Deploy, and apply the migrations with `pnpm db:migrate:remote` straight away: until they run, the new Worker fails against the old schema. They rename `users.oidc_email` to `email` in lowercase, add the account tables, and drop the OIDC sessions and login transactions, which signs everyone out. Emails are lowercased before the unique email index is built, so two users whose emails differ only in case stop the migration; merge or rename one first. Roles stay as they were, so the OIDC-era administrator remains administrator.
4. Issue initial passwords with `pnpm accounts:issue-passwords --remote`. It gives every active user without a password a random initial one, prints each email with its password once, and stores only the hash. Hand them out privately; each user replaces theirs at the first sign-in. A user without an email stops the script; set one with `UPDATE users SET email = '…' WHERE id = '…'` and run it again.
5. Sign in as the administrator, replace the initial password, and add a passkey under Settings › Account.

Between steps 3 and 4 the instance has users but no passwords, so nobody can sign in and the create-administrator screen does not appear. Run step 4 straight after step 3.

To roll back, deploy the previous Worker and restore the export from step 1. Accounts, passwords and passkeys created after the migration are lost.

## Operational checks

1. `GET /auth/session` without a cookie answers `setupRequired: false` on an instance with accounts, and `passwordReset` matches the mail configuration.
2. Sign in, reload, and sign out in a real browser. The session cookie is `__Secure-airkino.session_token`, Secure, HttpOnly, SameSite=Lax, and Path `/`.
3. Fetch `/.well-known/oauth-protected-resource/api`; with `OIDC_ISSUER` set, `authorization_servers` contains it.
