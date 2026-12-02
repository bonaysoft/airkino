Feature: Playlists
  Playlists are personal, ordered lists of what the library holds. They are the built-in
  Jellyfin server's playlists, so one made on the web is in every Jellyfin client and one made in
  Infuse is on the web. They live under Mine → Playlists.

  @playlists/jellyfin-shared @api
  Scenario: A playlist made on the web is in Jellyfin clients, and the other way round
    Given a member with a film in the library and a Jellyfin client signed in as them
    When they create a playlist with the film on the web
    Then the Jellyfin client lists that playlist with the film
    And a playlist the client creates is listed on the web with its entries

  @playlists/private @usecase
  Scenario: A playlist belongs to the member who made it
    Given a playlist another member made
    When a member asks for it, or tries to change or delete it
    Then it is not found

  @playlists/list-and-create @web
  Scenario: Mine → Playlists lists every playlist and makes new ones
    Given a member with playlists of films and of music
    When they open Playlists
    Then each playlist shows a mosaic of its first entries, its name and what it holds
    And All, Films & Series and Music filter them, and New playlist makes one by name

  @playlists/play-reorder-remove @web
  Scenario: A playlist plays all, shuffles, reorders and removes
    Given a member's playlist of several entries
    When they open it
    Then Play all opens the web player at the first entry and continues with the next one
    And Shuffle plays the entries in a random order
    And dragging an entry, or moving it with the keyboard, changes its place
    And removing an entry takes it out of the playlist

  @playlists/add-from-title @web
  Scenario: A title in the library can be added to a playlist from its page
    Given a film or series in the library
    When a member chooses More → Add to playlist on its page
    Then they pick one of their playlists, or make a new one, and the title is added at its end
