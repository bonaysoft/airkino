Feature: Languages
  Airtrove's menus and buttons are in the interface language, English or Chinese. Titles,
  overviews and posters are in the display language, set by each member or else by the instance.

  @languages/interface-follows-browser @web
  Scenario: Without a choice, the interface follows the browser's language
    Given a person who never chose an interface language
    When they open Airtrove in a Chinese browser
    Then the interface is in Chinese
    And in a browser of any other language it is in English

  @languages/interface-chosen @web
  Scenario: A member picks the interface language, and it switches at once
    Given a signed-in member on Settings › Account
    When they look at Interface language
    Then Browser, English and 中文 are offered and Browser is selected
    And picking English or 中文 switches the interface at once and is saved on their account
    And picking Browser again follows the browser's language

  @languages/interface-follows-account @api
  Scenario: The chosen interface language follows the member to another device
    Given a member who chose 中文 on their laptop
    When they sign in on their phone, whose browser is in English
    Then Airtrove opens in Chinese there too

  @languages/signed-out-pages @web
  Scenario: The signed-out pages can switch language
    Given a signed-out visitor on the sign-in, first-run or forgotten-password page
    When they switch between English and 中文
    Then the page changes language at once and this browser remembers it
    And once they sign in, their account's choice comes first, and an account with none keeps the one they picked

  @languages/signed-out-choice-kept-on-reload @e2e
  Scenario: The language picked on a signed-out page is in use again after a reload
    Given a signed-out visitor who picked 中文 on the sign-in page
    When they reload the page
    Then the page is in Chinese again, not in their browser's language

  @languages/display-apart-from-interface @web
  Scenario: The display language of titles is set apart from the interface language
    Given a signed-in member on Settings › Account
    When they pick a display language: Default, English, 中文 or Original
    Then titles, overviews and posters use it, while menus and buttons keep the interface language

  @languages/instance-display-language @api
  Scenario: The instance's display language is the default language of titles and overviews
    Given an administrator who sets the display language to English
    When a member who reads Airtrove in Chinese and has no display language of their own opens a title
    Then its name and overview are in English

  @languages/member-display-language-first @unit
  Scenario: A member's own display language comes before the instance's
    Given an instance whose display language is English
    When a member who chose their own display language opens a title
    Then its name and overview are in the member's language
    And a member with no choice of their own and no instance language sees their interface language
  @languages/interface-after-initial-password @e2e
  Scenario: The language a new member picks at sign-in is saved after they choose their password
    Given a new member who picks a language before signing in with their initial password
    When Airtrove asks them to choose their own password
    Then that page uses their chosen language without trying to save it yet
    And their account remembers the language after they choose their password
