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
  Scenario: A film not yet in the library says where it is or offers Request
    Given films the member has requested, has had approved, and has never asked for
    When they open each page
    Then the requested film waits for approval and the approved one waits for a release, neither playable
    And the film nobody asked for offers Request, which requests it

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

  @title/versions-and-locations @usecase
  Scenario: Identical copies in several storages are one version
    Given a film with two versions, one of them stored in two storages
    When a member reads its availability
    Then it has two versions, best quality first
    And the copied version lists both storages by name, the healthier one first, and plays from it
    And files in a disabled storage are left out

  @title/file-tech @domain
  Scenario: A file's container and codecs are read from its name
    Given release file names such as "Dune 2160p BluRay REMUX HEVC DV TrueHD 7.1.mkv"
    When the index describes the file
    Then it names the container, video codec, HDR format, bit depth, audio codec and channels the name states, and nothing it does not

  @title/default-version @web
  Scenario: The default version is the best one the browser can play
    Given a film with a 4K REMUX the browser cannot play and a 1080p WEB-DL it can
    When a member opens its page
    Then Play uses the 1080p WEB-DL
    And the version picker lists each version with its codecs, size, storages and whether the browser plays it

  @title/external-player @web
  Scenario: A version the browser cannot play opens in an external player
    Given a film whose chosen version the browser cannot play
    When a member opens its page
    Then the primary action is Play in IINA, which opens IINA on a play address of that version
    And no web player page opens for it

  @title/play-address @api
  Scenario: An external player plays a version without signing in
    Given a member who asks for a play address of a version
    When an external player opens the address without the member's session
    Then it plays the file from its storage
    And an address that was tampered with or has expired plays nothing

  @title/metadata-busy @api
  Scenario: A busy metadata service is reported, not hammered
    Given the metadata service answers that it is busy
    When a member opens a title
    Then they are told metadata is busy and to try again shortly
    And the metadata service is asked only once

  @title/core-first @web
  Scenario: A title's main details show without waiting for its extras
    Given a title whose ratings, collection and related films are slow to read
    When a member opens the title
    Then its name, artwork, overview and actions show first
    And the extras appear as they arrive
