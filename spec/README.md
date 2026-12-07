# Product specs

Behaviour-first product specs in Gherkin `.feature` files. This directory is the
source of truth for **what the product does**, independent of implementation.
There is **no Cucumber runner** — the `.feature` files are documentation, and tests
trace back to scenarios by id.

## Positioning

Airkino is a private media library in the cloud that needs no NAS: a large cloud drive is enough. It is for a self-hoster and a small circle of family and friends. It gets films, series, anime, music and books on request (a request is fulfilled automatically: a release is picked, downloaded by a pure-outbound download node or the hosted download service, and written straight into the user's cloud storage), organizes them invisibly, and serves them to every Jellyfin-compatible player and Stremio. The web app discovers, gets, browses and plays what a browser can play, with a complete player, and hands everything else to an external player.

It deliberately does not ship or enable any torrent site by default, does not host or proxy content for others, does not drive external downloaders such as qBittorrent or Transmission, does not offer self-registration, and is not a player client: it does not try to play what a browser cannot.

## Convention

- One `.feature` file per capability in `spec/features/` (`auth.feature`, `library.feature`, …).
- Each scenario carries two tags: the **id** `@<capability>/<slug>` and the **layer**
  that proves it (`@domain` / `@usecase` / `@web` / `@api` / `@e2e`):

  ```gherkin
  @library/save-resource @web
  Scenario: Saving an unsaved item marks it as saved
    Given an authenticated user and an item not in their library
    When they save the item
    Then the item is listed as saved
  ```

- The id never changes once written (rename = new id).
- Verify each scenario at the **cheapest layer that can prove it** — most land in
  usecase/web/api; reserve `@e2e` for genuinely cross-stack, hermetic journeys.
  BDD-lite must not turn every scenario into a slow E2E.

## Traceability

Each scenario's home test carries `[spec: <id>]` in its name, so you can trace a
scenario to the test that proves it (and back):

```ts
it('saving an unsaved item marks it saved [spec: library/save-resource]', …)
```

## Escalation

If a non-technical audience ever needs to *run* the Gherkin, wire `playwright-bdd`
(compiles `.feature` → Playwright, keeps the native runner). These are already real
`.feature` files, so that step is drop-in — no rewrite.
