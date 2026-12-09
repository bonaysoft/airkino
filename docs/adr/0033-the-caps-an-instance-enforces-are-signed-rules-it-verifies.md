# ADR 0033: The caps an instance enforces are signed rules it verifies

- Status: accepted
- Date: 2026-12-10

## Context

What an instance may do — how many members, storages or download nodes it may add, which Pro
features it may use — is decided by the instance itself, on a machine its owner runs. Until this
change the numbers lived in the instance's code, and the only thing the cloud said was whether a
license carried the `pro` entitlement. Two consequences followed. An edition that is not Pro
could not be expressed at all: Airtrove Plus, sold monthly, arrived with no entitlement and read as
Community. And an instance that answered its own sync could unlock itself by returning a licence
or an entitlement, because nothing in that answer was checkable.

The alternative considered was to keep the caps in code and read only the edition key from the
sync. That is one boolean narrower: it still lets the instance write the answer that unlocks it,
and it cannot express an edition the cloud adds or a cap the operator wants to change.

## Decision

1. **The cloud signs the rules, and the instance verifies them before it enforces anything.** A
   sync returns `rules`: its baseline caps, every edition of its product line with the caps and
   features each grants, and the edition its license holds, as a JWT of type `rules+jwt` signed
   with the key that signs license certificates. [rule: app/rules-are-verified]
2. **The verifying key is pinned in the build, not fetched.** A rewritten sync cannot bring its own
   key, so forging the answer means forging a signature or changing this build. A deployment that
   talks to another cloud, such as the end-to-end stack, names its key with `LICENSE_RULES_KEY`.
   [rule: app/rules-key-is-pinned]
## Consequences

- A document that does not verify grants nothing: a bad signature, another subject, another product
  line or an expired document is treated as no rules, and the instance falls back to the caps this
  build states, which are Community's, and to the `pro` entitlement for features.
- A refusal names the edition that lifts it, in `edition` beside `limit` or `feature`, so the client
  offers every edition above the one held rather than a single upgrade path.
- Caps are edited in the cloud's dashboard per edition and per baseline, and reach every instance
  at its next sync; no instance release is needed to change them.
- An instance offline for longer than the document's seven days falls back to Community's caps and
  the `pro` entitlement, so a stale copy never grants more than a fresh one.
- The tier an instance holds, what each other tier allows and where to buy it are one signed
  document, so the upgrade screen and the refusal offer the same set without a second request.
- A new limit or feature key is a change on both sides: the cloud states it for the product line,
  and this build must name it to count against it.
- A determined owner can still patch the check, as with any code they run. The cost of that is a
  rebuild and a redeploy of this repository, not an edited response.
