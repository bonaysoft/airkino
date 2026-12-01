Feature: Jellyfin
  Airkino serves a Jellyfin server at /jellyfin, so Jellyfin clients can browse and play
  what Airkino archived, as the person signed in.

  @jellyfin/app-password @api
  Scenario: Sign in to a Jellyfin client with an app password
    Given an Airkino user generated an app password on the settings page
    When a client signs in with the server address https://<domain>/jellyfin, that user's name and the app password
    Then the sign-in succeeds
    And after the password is revoked, signing in with it fails

  @jellyfin/archived-visible-without-scan @api
  Scenario: Archived media plays without a library scan
    Given the Airkino downloader archived a film and an episode of a series to a storage
    When a client browses the library and plays them
    Then both are visible at once, and the play request is a 302 to a direct link from the storage

  @jellyfin/progress-sync @api
  Scenario: Playback progress follows the user across clients
    Given a user played a title halfway on one client
    When they open another client
    Then the title is in Continue Watching and resumes from where they stopped

  @jellyfin/scan-existing-files @api
  Scenario: Scan files already in a storage
    Given a storage holds films the user uploaded themselves
    When an administrator starts a scan
    Then the films are identified and appear in the library
