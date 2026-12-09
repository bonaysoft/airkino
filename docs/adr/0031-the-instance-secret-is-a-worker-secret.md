# ADR 0031: The instance secret is a Worker secret the deploy sets

- Status: accepted
- Date: 2026-12-09

## Context

Every instance secret is derived from one value: the session key Better Auth signs with, the key
that seals connector credentials, and the key that signs download references. An instance that has
none made one on first use and kept it in D1, under `site_settings.instance_secret`, so a fork's
first deploy needed no secret set by hand.

That copy is plaintext in the database. Anyone holding only D1 read — a role or token that cannot
deploy the Worker — can read it with `wrangler d1 execute` or export it with the database, and it
travels with every export, backup and copy of the database, where a fork's database starts as a
copy of another's. A Worker secret has no read path at all: it is written, never read back, by the
dashboard, the API or wrangler.

The value cannot simply be moved when someone remembers to, because a new value signs everyone out
and makes every sealed credential unreadable, so the move has to be made by the deploy that is
already the one place telling the Worker what to run.

## Decision

1. **The instance secret is the Worker secret `CRYPTO_SECRET`.** The runtime reads it, and the copy
   an instance kept in D1 only until that deploy moved it out. [rule: app/the-instance-secret-is-a-worker-secret]
2. **`pnpm run deploy` sets it in the version it publishes**, with `wrangler deploy --secrets-file`,
   so no request reaches the new version before the secret does. A fork's first deploy makes one
   and says so; an instance that kept one in D1 has that value carried over, so nothing is signed
   out; an instance that already carries the secret is left alone.
   [rule: app/the-instance-secret-is-a-worker-secret]
3. **Nothing else makes one.** A runtime without `CRYPTO_SECRET` refuses to serve and names it,
   rather than inventing a value; `pnpm dev` writes a local one to `.dev.vars` before it starts.
   [rule: app/one-maker-of-the-instance-secret]
4. **The deploy takes the copy out of D1, and only once the Worker carries the secret: on the production
   branch, and never on a preview build or a dry run.** It never writes one there.
   [rule: app/deploy-leaves-no-instance-secret-in-d1]

## Consequences

- A secret read needs more than read access to the database: it needs the Worker's deploy rights,
  and those can already run any code the account's Worker runs.
- A Worker secret cannot be read back, so the operator keeps the only copy. A deploy that makes one
  says so, and the value must be kept before the Worker is deleted or the secret replaced.
- A Worker deployed without the secret serves nothing but an error naming `CRYPTO_SECRET`, so a
  deploy outside `pnpm run deploy` is a loud failure rather than a second, silent way in.
- The old name, `INSTANCE_SECRET`, is not read. An instance that set it by hand must set
  `CRYPTO_SECRET` to that same value, because the deploy refuses to make a new one where the old
  name is set rather than rotate it.
- Rolling back to a version from before this decision needs `INSTANCE_SECRET` set to the same value
  as `CRYPTO_SECRET` by hand, because that version does not read `CRYPTO_SECRET`.
- `site_settings` keeps its `instance_secret` key in the schema, so the deploy can still read the
  copy an old instance holds; dropping it needs a table rebuild, filed as a follow-up.
- A preview build for another branch publishes a version of its own, so it carries the secret D1
  keeps into that version when there is one and otherwise publishes without touching the Worker's
  secret; it leaves the copy where it is, so the copy goes when the production merge publishes the
  version that no longer reads it.
- Two first deploys of one new fork that run at once each make a secret and the later one wins. An
  instance that new holds nothing to lose, and the next deploy keeps whatever is left on the Worker.
