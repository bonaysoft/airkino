# Product specs

Behaviour-first product specs in Gherkin `.feature` files. This directory is the
source of truth for **what the product does**, independent of implementation.
There is **no Cucumber runner** — the `.feature` files are documentation, and tests
trace back to scenarios by id.

## Positioning

Airtrove is a private media library in the cloud that needs no NAS: a large cloud drive is enough. It is for a self-hoster and a small circle of family and friends. It gets films, series, anime, music and books on request (a request is fulfilled automatically: a release is picked, downloaded by a pure-outbound download node or the hosted download service, and written straight into the user's cloud storage), organizes them invisibly, and serves them to every Jellyfin-compatible player and Stremio. The web app discovers, gets, browses and plays what a browser can play, with a complete player, and hands everything else to an external player.

It deliberately does not ship or enable any torrent site by default, does not host or proxy content for others, does not drive external downloaders such as qBittorrent or Transmission, does not offer self-registration, does not offer web novels (a novel published as a book is a book), and is not a player client: it does not try to play what a browser cannot.

## Convention

- A feature file holds one capability a member would name, such as `downloads` or
  `subtitles`, in kebab-case. A page, a role or a layer is not a capability: what an
  administrator does to storages is in `storages.feature`. A capability past 30 scenarios,
  or with plainly separate parts, is a folder of one file per part, such as
  `music/artists.feature`.
- A scenario states one behavior in product language, named for the rule it holds. It has
  no tables, HTTP paths, status codes, selectors or mocks, and describes nothing another
  project does, such as the cloud's or AirMeta's insides.
- It carries two tags: its id, the file's path under `spec/features/` and a name, and the
  layer that proves it (`@unit`, `@web`, `@api` or `@e2e`), the cheapest that can prove all
  of it. `spec/lint.yaml` maps each layer to where its tests live.

  ```gherkin
  @music/artists/top-songs @unit
  Scenario: An artist page lists the artist's most listened songs
  ```

- A changed behavior is edited where its scenario stands and keeps its id. A moved or merged
  scenario gets the id of its new place.

## Traceability

The tests that prove a scenario carry `[spec: <id>]` in their name, or in a comment above a
Go test, at the scenario's layer. A test at another layer may cover the same code, but does
not carry the id. There is no BDD runner.

```ts
it('lists the top songs in order [spec: music/artists/top-songs]', …)
```
