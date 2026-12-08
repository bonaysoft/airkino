Feature: Install
  Airtrove is a web app a member can install on a phone or a desktop, so it opens from the home
  screen like an app of its own, without a browser's address bar.

  @install/browser-can-install @e2e
  Scenario: A browser is told enough to install Airtrove as an app
    Given a member who opens Airtrove in a browser that can install web apps
    When the browser reads how Airtrove describes itself
    Then it finds the app's name, where the app starts, and that it opens as an app of its own
    And it finds an icon of 192 and of 512 pixels, each one loading at the size it claims
