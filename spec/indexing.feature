Feature: Indexing
  Administrators decide where releases are searched (indexers) and which release fulfils a
  request (rules), one paragraph per media kind.

  @indexing/rules-pick @domain
  Scenario: The rules choose the best acceptable release
    Given releases of different tiers, seeders, sizes and names
    When the rules choose for a film, a season, an album and a book
    Then the first wanted tier with an acceptable release wins, and within a tier the one a browser can play comes first
    And releases with too few seeders, too large, of an unwanted tier or with an excluded word are never chosen

  @indexing/release-of-title @domain
  Scenario: Only a release of the wanted title is chosen
    Given releases that name the film, the same name in another year, another film and a collection
    When the rules choose for the film
    Then only a release whose reported id is the film's, or that names one of its titles and its year (or one either side), is chosen

  @indexing/search-english-first @usecase
  Scenario: A film or episode is searched by its English title first
    Given an instance that reads metadata in Chinese
    When a request or Stremio searches for a film or an episode
    Then the indexers are searched by the English title first and by the Chinese title only when that finds nothing acceptable
    And an episode is searched by its number first and by its season pack next, the pack judged by the size of one episode

  @indexing/rules-preview @web
  Scenario: The rules preview follows every change
    Given the Rules tab with the releases found for a sample film
    When the administrator changes a rule
    Then the preview shows the release the changed rules would choose, without saving first
    And saving keeps the rules

  @indexing/never-get-list @web
  Scenario: The administrator keeps a list of titles that are never fetched
    Given the Rules tab
    When the administrator adds a title to Never get and removes another
    Then the list shows the change

  @indexing/knaben-form @web
  Scenario: Adding a public indexer offers its default address
    Given an instance with no indexers
    When an administrator chooses Knaben, YTS, TorrentsCSV or SubsPlease in the add form
    Then the form fills in the selected indexer's default address
    And the indexer is created only when the administrator submits the form

  @indexing/public-sources @api
  Scenario: Configured public indexers provide releases to the normal search flow
    Given an administrator added YTS, TorrentsCSV and SubsPlease
    When a member searches for releases
    Then search returns each source's downloadable releases in the same format
    And the administrator can check each indexer's connection

  @indexing/torznab-form @web
  Scenario: Jackett is configured through the Torznab form
    Given an administrator opens the add indexer form
    When they open the type menu
    Then Knaben, YTS, TorrentsCSV and SubsPlease come first, followed by Prowlarr and Torznab
    And choosing Torznab prefills the Jackett aggregate endpoint and submits a Torznab indexer
    And editing a previously saved Jackett indexer keeps its address and API key

  @indexing/expand-indexer-types @api
  Scenario: Adding public indexer types preserves existing settings and check history
    Given an indexer has configured media kinds, a priority, and a saved connection check
    When the public indexer types migration is applied
    Then the indexer, its preferences, and its check are preserved

  @indexing/indexer-health @web
  Scenario: Each indexer shows its health history, priority and use
    Given indexers with a day of health probes and a week of searches
    When an administrator opens the Indexers tab
    Then each indexer shows its probes as ticks, its state, its priority, what it is used for and its weekly stats

  @indexing/single-header-action @web
  Scenario: Indexers tab has a single add button in the top bar and no duplicate heading
    Given an administrator on the Indexers tab of Admin › Indexing
    When the page renders
    Then there is only one "Add indexer" button, in the top bar
    And there is no duplicate "Indexers" heading below the top bar so content starts immediately under it

  @indexing/indexer-activity @usecase
  Scenario: Health probes and searches are recorded per indexer
    Given enabled indexers, one failing
    When they are probed and searched for a request
    Then each probe and search is kept, with the failing one marked since it started failing

  @indexing/torznab @usecase
  Scenario: Jackett and Torznab indexers are searched over Torznab
    Given a Torznab endpoint answering an RSS feed
    When it is searched
    Then each item becomes a release with its seeders, size, info hash and magnet link, and the API key is kept out of links
