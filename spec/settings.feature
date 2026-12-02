Feature: Settings
  Personal settings hold only what belongs to the signed-in user.

  @settings/personal-only @web
  Scenario: Personal settings contain only the user's own profile, connectors and client access
    Given an authenticated user
    When they open personal settings
    Then they see their profile, their connectors, and their Jellyfin and Stremio access, and nothing about storages or downloaders
    And the old storages address takes an administrator to the system Storages page

  @settings/appearance @web
  Scenario: The appearance follows the device until the user picks Light or Dark
    Given a signed-in user on Settings › Account
    When they look at Appearance
    Then System is selected
    And picking Light or Dark switches the page at once and is remembered the next time they open Airkino

  @settings/appearance-first-paint @e2e
  Scenario: The chosen appearance is in place before the first frame
    Given a user who picked Light, or whose device prefers light and who follows the system
    When they reload or open Airkino
    Then the page is light before the app's code runs, so it never flashes dark

  @settings/appearance-artwork-stays-dark @e2e
  Scenario: Artwork regions stay dark in the light appearance
    Given the light appearance
    When the user opens the sign-in page or a title page
    Then the sign-in page and the title's backdrop stage keep their dark scrim and light text, while the rest of the page is light

  @settings/players @web
  Scenario: Players are set up from Settings
    Given a signed-in user on Settings › Players
    Then they can copy the server address for Jellyfin players
    And they can create an app password, see it once and copy it, and revoke an app password
    And they can copy and reset their Stremio addon link
    And they can choose which player Play uses on title pages
