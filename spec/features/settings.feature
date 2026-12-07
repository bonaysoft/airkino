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

  @settings/appearance-menu @web
  Scenario: The appearance can also be picked from the user menu
    Given a signed-in user
    When they open the user menu at the foot of the navigation
    Then it shows the current appearance
    And picking System, Light or Dark there switches the page at once and is the same choice as Settings › Account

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

  @settings/interface-language-browser @web
  Scenario: Without a choice, the interface follows the browser's language
    Given a person who never chose an interface language
    When they open Airkino in a Chinese browser
    Then the interface is in Chinese
    And in a browser of any other language it is in English

  @settings/interface-language @web
  Scenario: The interface language is chosen in Settings › Account
    Given a signed-in member on Settings › Account
    When they look at Interface language
    Then Browser, English and 中文 are offered and Browser is selected
    And picking English or 中文 switches the interface at once and is saved on their account
    And picking Browser again follows the browser's language

  @settings/interface-language-account @api
  Scenario: The chosen interface language follows the member to another device
    Given a member who chose 中文 on their laptop
    When they sign in on their phone, whose browser is in English
    Then Airkino opens in Chinese there too

  @settings/display-language @web
  Scenario: The display language of titles is set apart from the interface language
    Given a signed-in member on Settings › Account
    When they pick a display language: Default, English, 中文 or Original
    Then titles, overviews and posters use it, while menus and buttons keep the interface language
    And Default takes the administrator's language, or the interface language when there is none

  @settings/players @web
  Scenario: Players are set up from Settings
    Given a signed-in user on Settings › Players
    Then they can copy the server address for Jellyfin players
    And they can create an app password, see it once and copy it, and revoke an app password
    And they can copy and reset their Stremio addon link
    And they can choose which player Play uses on title pages
