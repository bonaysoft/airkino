Feature: Admin connectors
  Administrators manage external connectors (media sources, indexers, downloaders).
  Connector config is stored; credentials never appear in list/summary responses.

  @admin/media-source-crud @api
  Scenario: An administrator manages a media source without leaking credentials
    Given an authenticated administrator
    When they create, fetch, update, and delete a media source
    Then each step succeeds and summary responses omit credentials

  @admin/shared-storages @api
  Scenario: Storages and downloaders configured by an administrator serve every user
    Given an authenticated administrator who creates a storage and a downloader
    When a regular user submits a download
    Then the regular user can choose that downloader and the download goes to the default storage

  @admin/storage-write-requires-admin @api @web
  Scenario: Only administrators manage storages and downloaders
    Given an authenticated regular user
    When they try to create, change, delete or probe a storage or a downloader
    Then each request is refused as forbidden
    And the System group with Downloaders and Storages is not shown to them

  @admin/ownership-migration @api
  Scenario: Existing per-user storages and downloaders survive the move to shared configuration
    Given two users who each configured their own storage, default storage and downloader before the upgrade
    When the upgrade is applied
    Then all of those storages and downloaders still exist and can be used
    And exactly one storage is the default, the earliest of the former defaults

  @admin/builtin-knaben-opt-in @api
  Scenario: 内置 Knaben 需要管理员手动开启
    Given 一个新安装的实例
    When 管理员搜索资源
    Then 没有启用任何搜种站，提示去 Settings > Indexers 添加；管理员启用 Knaben 并可修改其地址后，搜索由 Knaben 提供，上游失败或限流时优雅降级

  @admin/tmdb-dual-mode @api
  Scenario: TMDB media source supports managed and custom API key modes with runtime config
    Given an authenticated administrator
    When they read runtime configuration and switch TMDB between managed and custom modes
    Then runtime configuration reports the active mode and readiness, and custom mode connects directly to TMDB
