# ADR 0032: The plugins Airtrove runs are Airtrove's choice

- Status: accepted
- Date: 2026-12-08
- Issue: [#482](https://github.com/bonaysoft/airtrove/issues/482)

## Context

Airfin can load plugins from a database table. Letting that table select plugins independently of the host would give two components authority over work such as recording playback and sending notifications.

## Decision

Airtrove composes one registry for its own modules. It selects plugins in code and leaves each capability with a single owner. Modules use that registry without consulting the Airfin plugin table. [rule: app/plugins-composed-by-airtrove]

## Consequences

Changing the plugin set requires a release. Airfin's own protocol routes have a separate registry until the host can supply theirs.
