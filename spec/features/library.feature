Feature: Library
  A user's saved/watched media, keyed by media key.

  @library/list-states @web
  Scenario: The library reflects the saved/watched state of the user's items
    Given a user with saved items
    When the library loads
    Then each item reports its saved/watched status

  @library/save-resource @web
  Scenario: Saving an unsaved item marks it as saved
    Given an authenticated user and an item not in their library
    When they save the item
    Then the item is listed as saved

  @library/watch-resource @web
  Scenario: Marking an item watched records it as watched and saved
    Given an authenticated user
    When they mark an item watched
    Then the item reports the watched status

  @library/remove-resource @web
  Scenario: Removing a saved item drops it from the library
    Given a user with a saved item
    When they remove it
    Then the item is no longer in the library

  @library/book-music-no-tmdb @api
  Scenario: Book and music kinds are served without a TMDB source
    Given no TMDB media source is configured
    When the library is listed for the book or music kind
    Then the API returns an empty page instead of an error

  @library/archived-media-indexed @api
  Scenario: Archived titles enter the media index
    Given a movie download and a series season-pack download completed and archived by an Airkino downloader
    When the media index is queried by TMDB ID or IMDb ID (with season and episode for the series)
    Then it shows the storage and location of the matching file, and its quality

  @library/anime-absolute-number @usecase
  Scenario: An anime episode numbered from the start of the series enters the index at its season and episode
    Given a downloaded anime episode whose file name gives only its number from the start of the series, such as "One Piece - 1100"
    When the file is added to the media index
    Then it is placed at the TMDB season and episode that aired on the day ani.zip gives for that number
    And a file that ani.zip or TMDB cannot place is indexed without an episode number, as before

  @library/saved-list-from-instance @api
  Scenario: The saved list shows every title from its item's card
    Given a member with many saved titles
    When they open their saved films while AirMeta cannot be reached
    Then every poster and title shows from a single request
    And the metadata service is not asked

  @library/new-title-kept @usecase
  Scenario: A newly saved title is ready for every list
    When a member saves a title the instance has not read before
    Then its card is read once and kept on its item
    And later lists show it without asking the metadata service

  @library/scanned-in-web-library @api
  Scenario: A film found by a storage scan is in the web library
    Given a storage holds a film that Airkino did not download
    When an administrator scans that storage and the film is identified
    Then the film is listed in Films › Library and plays from there

  @library/file-removed @api
  Scenario: A work whose files are gone leaves the library
    Given the library holds a film a member saved
    When the film's only file is removed
    Then the film is no longer in Films › Library or in Jellyfin clients
    And it stays on the member's Saved list as a work the library does not hold

  @library/saved-list-every-kind @api
  Scenario: The saved list is one list for every kind
    Given a member saved a film, an album and a book, and the library holds none of them
    When they open Saved for films, music and books
    Then each kind's Saved lists its work with its title and artwork

  @library/sweep-reaches-every-work @usecase
  Scenario: The sweep of works nothing needs reaches them however many kept works come first
    Given more works that members keep than one sweep reads, all older than a work nothing needs
    When the sweep runs as many times as it takes to pass them
    Then the work nothing needs is removed, and no kept work is
