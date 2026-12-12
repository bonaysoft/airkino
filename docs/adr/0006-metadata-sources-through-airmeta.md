# ADR 0006: Metadata providers read through AirMeta or directly

- Status: accepted
- Date: 2026-12-01

## Context

TMDB alone could be read through a proxy, configured by a full mirror base URL in an environment variable. MusicBrainz and the Cover Art Archive were read directly and could not use one. AirMeta, a public metadata service run separately from Airtrove, serves several providers from one origin, each in the provider's own API shape, and lists the providers it serves. Airtrove needs one rule for every provider, without proxy-specific code in its adapters, and an instance should need no configuration to read metadata.

## Decision

1. **AirMeta's origin is built into the code.** A deployment configures nothing to read it; only tests stand it in. [rule: app/airmeta-origin-is-built-in] [rule: app/outside-origins-are-not-configured]
2. **For providers with selectable connections, one adapter reads either target. Composed book and music data follow [ADR 0021](0021-airmeta-composes-public-metadata.md).** The proxy reads the provider through AirMeta; direct reads the provider itself with the instance's own key where one is needed. A use case resolves the source's target, and the provider adapters read whatever target they are given, with no branch on the connection. [rule: app/providers-read-a-source-target]
3. **The instance identifies itself to AirMeta** with its installation ID and a proof signed by its own key, and strips both before a redirect leaves AirMeta.

## Consequences

- A new selectable provider needs a source row and a direct base URL in Airtrove, not a new configuration variable.
- Image URLs in answers stay on the providers' public hosts; only API reads go through the target.
- A local development instance reads the production AirMeta; the test suites and the e2e stack stand it in.
