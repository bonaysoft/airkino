Feature: Stremio addon
  Airkino serves a built-in Stremio addon for each user, so films and series can be
  played from Stremio: from the media index when they are archived, or while they
  download when they are not.

  @stremio/install @api
  Scenario: Install the addon
    Given an Airkino user
    When they open the Stremio install link from the settings page
    Then Stremio can read the manifest and gets streams for films and series

  @stremio/cached-stream @api
  Scenario: A cached title plays directly
    Given the media index holds the film
    When Stremio asks for its streams and picks "Cached"
    Then it is redirected to a direct link from the storage

  @stremio/cached-stream-reread @usecase
  Scenario: A cached title starts without asking the storage for every read
    Given Stremio has just started playing a cached film
    When its player reads the start, the end and other parts of the file before the first frame
    Then every read after the first is redirected to the same link without asking the storage again
    And a file the storage no longer holds, and that nobody opened in the last few minutes, still says it is missing

  @stremio/cached-with-alternatives @usecase
  Scenario: A cached title still offers its other releases
    Given the media index holds one release of the film
    When Stremio asks for its streams
    Then the cached stream comes first, followed by the other releases that pass the rules, and the cached release is not offered again

  @stremio/live-stream @e2e
  Scenario: An uncached title streams while it downloads
    Given the media index does not hold the film
    When Stremio picks "Stream while downloading"
    Then playback starts and can be seeked, and once the download finishes the film is in the media index and the Jellyfin library

  @stremio/release-rules @usecase
  Scenario: Live candidates follow the fulfilment rules and indexer priority
    Given the media index does not hold the film and the instance has fulfilment rules
    When Stremio asks for its streams
    Then only releases of that title that pass the rules are offered, searched and ranked as automatic fulfilment searches and ranks them, so the first stream is the release a request would get

  @stremio/active-download @usecase
  Scenario: An in-progress download is offered first and reused
    Given the film is already downloading on an Airkino downloader
    When Stremio asks for its streams and picks it
    Then the active download appears first and playback reuses it without starting a second download

  @stremio/token-reset @api
  Scenario: Reset the token
    Given the user reset their Stremio token
    When the old link is used
    Then it is rejected, and the new link works

  @stremio/secret-change @api
  Scenario: Install link stays usable after the instance secret changes
    Given an Airkino user whose Stremio token was created under an older instance secret
    When they read their Stremio install link from the settings page
    Then Stremio can read the manifest with that link, while the old link is rejected

  @stremio/concurrency-limit @api
  Scenario: Concurrent stream limit
    Given the user already has as many streams downloading as the limit allows
    When they start another one
    Then it is refused with the reason

  @stremio/no-local-quota-guess @api
  Scenario: A live stream is not refused by a local guess of hosted capacity
    Given the hosted downloader already runs as many downloads as the account's concurrent task limit
    When Stremio picks a live stream that is not downloading yet
    Then the download is submitted to the cloud's queue rather than refused, and a player retry reuses it instead of starting another

  @stremio/switch-release @api
  Scenario: Picking another release pauses the user's earlier stream
    Given a user is streaming one release of a film while it downloads
    When they pick another release in Stremio
    Then the earlier download is paused, not canceled, and another user's downloads are untouched
    When they pick the first release again
    Then its download resumes instead of starting over

  @stremio/queued-stream @api
  Scenario: A stream waiting for its turn tells the player to retry
    Given the hosted downloader's queue holds the stream's download
    When Stremio asks for the stream before a node has started it
    Then it is answered as queued with a time to retry, and the retry reuses the same download
