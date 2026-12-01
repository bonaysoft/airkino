Feature: Settings
  Personal settings hold only what belongs to the signed-in user.

  @settings/personal-only @web
  Scenario: Personal settings contain only the user's own profile, connectors and client access
    Given an authenticated user
    When they open personal settings
    Then they see their profile, their connectors, and their Jellyfin and Stremio access, and nothing about storages or downloaders
    And the old storages address takes an administrator to the system Storages page
