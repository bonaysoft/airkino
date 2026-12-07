Feature: Jellyfin
  Airkino serves a Jellyfin server at /jellyfin, so Jellyfin clients can browse and play
  what Airkino archived, as the person signed in.

  @jellyfin/app-password @api
  Scenario: Sign in to a Jellyfin client with an app password
    Given an Airkino user generated an app password on the settings page
    When a client signs in with the server address https://<domain>/jellyfin, that user's name and the app password
    Then the sign-in succeeds
    And after the password is revoked, signing in with it fails

  @jellyfin/guid-user-id @api
  Scenario: A client takes the user id it is given and sends it back
    Given an Airkino user whose account id is not a GUID
    When a Jellyfin client signs in as that user
    Then the user id it receives is a GUID
    And the client lists that user's libraries with the id written with or without dashes, in either case

  @jellyfin/desktop-connect @api
  Scenario: Jellyfin Desktop connects and learns there is no web app
    Given Jellyfin Desktop is pointed at https://<domain>/jellyfin
    When it checks the address
    Then it finds the server at https://<domain>/jellyfin instead of retrying
    And the page it opens says Airkino has no Jellyfin web app and names the apps that work
    And Jellyfin Desktop itself goes on from that page to Airkino, where videos play through its mpv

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

  @jellyfin/music-and-books @api
  Scenario: Music and books are in Jellyfin clients
    Given the library holds an album, an ebook and an audiobook
    When a Jellyfin client browses its libraries
    Then it finds a music library with the album under its artist, and a books library with the book and the audiobook
    And the album's tracks play in track order

  @jellyfin/saved-is-favourite @api
  Scenario: Saved in Airkino is Favourite in a Jellyfin client
    Given a member saved a film the library holds
    When they open a Jellyfin client
    Then the film is among their favourites
    And a film they mark as a favourite there is on their Saved list in Airkino

  @jellyfin/watched-is-played @api
  Scenario: Watched in Airkino is Played in a Jellyfin client
    Given a member finished an episode in a Jellyfin client
    When they open the series in Airkino
    Then the episode shows as watched
    And an episode they mark watched in Airkino shows as played in the client

  @jellyfin/unheld-hidden @api
  Scenario: A work the library does not hold is in no client list
    Given a member saved a film and put a song in a playlist, and the library holds neither
    When a Jellyfin client lists libraries, favourites, playlists, search results and what to resume
    Then neither appears
