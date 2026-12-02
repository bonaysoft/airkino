Feature: Title page
  A film's page shows its artwork, says where it stands in the library, and offers one action
  that follows that state: play it, play it while it arrives, wait, or get it.

  @title/play-from-library @web
  Scenario: A film in the library plays in the web player
    Given a film whose files are in the library
    When a member opens its page
    Then the primary action is Play, with the chosen version's quality and size beside it
    And Play opens the web player on that version's stream

  @title/play-while-downloading @web
  Scenario: A film on its way plays while it downloads for the member who may watch it
    Given a film whose download is running and playable for the member
    When they open its page
    Then the primary action is Play now with the download's progress
    And Play now opens the web player on the download's file
    And a member who may not watch it sees it arriving, with no way to play yet

  @title/waiting-and-get @web
  Scenario: A film not yet in the library says where it is or offers Get it
    Given films the member has requested, has had approved, and has never asked for
    When they open each page
    Then the requested film waits for approval and the approved one waits for a release, neither playable
    And the film nobody asked for offers Get it, which requests it

  @title/save-mark @web
  Scenario: The save mark switches between want to watch, watched and unsaved
    Given a film the member has not saved
    When they mark it want to watch, then watched, then remove the mark
    Then the mark shows each state and the library state follows it

  @title/rows @web
  Scenario: A film's page lists its collection, cast and the director's other films
    Given a film that belongs to a collection and whose director made other films
    When a member opens its page
    Then the page shows the logo art, the collection in release order with this film marked, the cast and the director's other films

  @title/details-extras @usecase
  Scenario: Film details carry the collection, the director's films and the logo art
    Given TMDB knows the film's collection, its director's films and logos in several languages
    When the film's details are read
    Then they carry the collection's films in release order, the director's other films and the logo in the reader's language
    And a collection or credits lookup that fails leaves those rows empty instead of failing the page
