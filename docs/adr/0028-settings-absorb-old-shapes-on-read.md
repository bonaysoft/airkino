# ADR 0028: A changed setting shape is absorbed on read, not migrated

- Status: accepted
- Date: 2026-12-08

## Context

A site setting is one row of `site_settings`, holding whatever shape the code that wrote it had. `fulfilment_rules` changed shape: what every media kind shares (how often a search retries, whether a held title is upgraded) moved out of `video` into `automation`, and the upgrade ceiling became one per kind. Rows written before that hold the settings under `video`.

Two ways keep those rows readable. A migration rewrites every stored row into the new shape once, and the reading code knows only the new shape. Or the setting's schema accepts the older shape and normalizes it while reading, and the writing schema stays strict.

The first runs once and its correctness is shown on the data it ran over; a row restored from a backup, or an instance that skipped the deploy carrying it, is not covered. The second covers every row whenever it is read, and leaves nothing behind to run again.

## Decision

1. **A setting that changes shape is normalized while it is read.** The setting's schema in `shared/settings.ts` parses both the current and the older shape and returns the current one; the request schema that writes it accepts only the current one. No migration is written for a settings shape. [rule: app/settings-normalized-on-read]

## Consequences

- Reading an older row returns the settings it held, and the next save writes the current shape, so an instance converges one save at a time.
- A shape that cannot be derived from what the older row holds belongs to the saving code: it is absent, and the current defaults fill it.
- The reading schema carries the older keys until no instance can hold them. That cost is paid on every read of the setting, and removing them is a change to that one schema.
