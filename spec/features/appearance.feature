Feature: Appearance
  Airtrove is light or dark, following the device until a member picks one.

  @appearance/follows-device-until-chosen @web
  Scenario: The appearance follows the device until the member picks Light or Dark
    Given a signed-in member who never picked an appearance
    When they pick Light or Dark, under Settings › Account or in the user menu
    Then the page switches at once, both places show the same choice, and it is remembered the next time they open Airtrove
    And picking System follows the device again

  @appearance/first-paint @e2e
  Scenario: The chosen appearance is in place before the first frame
    Given a user who picked Light, or whose device prefers light and who follows the system
    When they reload or open Airtrove
    Then the page is light before the app's code runs, so it never flashes dark

  @appearance/artwork-stays-dark @e2e
  Scenario: Artwork regions stay dark in the light appearance
    Given the light appearance
    When the user opens the sign-in page or a title page
    Then the sign-in page and the title's backdrop stage keep their dark scrim and light text, while the rest of the page is light
