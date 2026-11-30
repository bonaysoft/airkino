Feature: Admin connectors
  Administrators manage external connectors (media sources, indexers, downloaders).
  Connector config is stored; credentials never appear in list/summary responses.

  @admin/media-source-crud @api
  Scenario: An administrator manages a media source without leaking credentials
    Given an authenticated administrator
    When they create, fetch, update, and delete a media source
    Then each step succeeds and summary responses omit credentials

  @admin/downloader-crud @api
  Scenario: An administrator manages downloaders scoped to their own user
    Given an authenticated administrator
    When they create, list, and delete a downloader
    Then each step succeeds and only their own downloaders are listed

  @admin/builtin-knaben-indexer @api
  Scenario: Built-in Knaben indexer is enabled by default and can be toggled without affecting Prowlarr
    Given an authenticated administrator and no configured Prowlarr indexer
    When they search torrents with default settings, toggle Knaben off and on, and configure Prowlarr
    Then Knaben serves searches by default, can be disabled or enabled independently, and degrades gracefully on upstream failure or rate limiting

  @admin/tmdb-dual-mode @api
  Scenario: TMDB media source supports managed and custom API key modes with runtime config
    Given an authenticated administrator
    When they read runtime configuration and switch TMDB between managed and custom modes
    Then runtime configuration reports the active mode and readiness, and custom mode connects directly to TMDB
