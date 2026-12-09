# ADR 0032: The plugins Airtrove runs are Airtrove's choice

- Status: accepted
- Date: 2026-12-08
- Issue: [#482](https://github.com/bonaysoft/airtrove/issues/482)

## Context

`@tftt/airfin-core` ships seven built-in plugins — film series, smart collections, IntroDB markers, Fanart.tv artwork, Trakt scrobbling, playback reporting and outbound webhooks — and keeps their state in `jf_plugins`. Airtrove mounted that server whole and let the table decide.

- **Three of the seven repeat a module Airtrove already has.** Playback reporting writes a history nothing reads, and outbound webhooks and Trakt scrobbling repeat the notifications and subscriptions modules.
- **Nothing wrote the table.** The one plugin that defaults to installed ran, and the rest never could. So the episode markers the web player asks for were always empty — Skip intro and the credits countdown could not appear — while collections rebuilt themselves from the same table read the other way.

The alternatives were to seed the table with every plugin installed, or to build an administrator page over it. Both make the table the source of truth for Airtrove's behavior, and no code or screen in Airtrove could then keep it in step with the modules that already do that work.

## Decision

1. **One place composes the plugins Airtrove runs: `server/plugins.ts`.** Every caller that needs a plugin's behavior — the shelf's collections rebuild and the library's episode markers — gets its registry from there. [rule: app/plugins-composed-by-airtrove]
2. **The plugin table is neither read nor written.** A plugin runs because Airtrove lists it there, with the defaults that list sets. There is no administrator switch, and no row to seed, migrate, or keep in step. [rule: app/plugins-composed-by-airtrove]
3. **A behavior Airtrove already has is not run twice.** Playback reporting and outbound webhooks stay out of the list: watch history belongs to the shelf and notifications to the notifications module. [rule: app/no-duplicated-plugin-behavior]

## Consequences

- Adding a plugin, or changing what one does, is a change to `server/plugins.ts`, reviewed with the rest of the code.
- The Jellyfin protocol's routes build a registry of their own inside `@tftt/airfin-core`, which a host cannot replace, so the routes its clients call keep the airfin defaults until airfin takes one ([airfin#18](https://github.com/bonaysoft/airfin/issues/18)). What Airtrove lists reaches its own screens and its API.
- A plugin that needs a third-party credential takes it from a setting Airtrove holds, never from the plugin table.
