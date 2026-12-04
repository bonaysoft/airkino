Feature: Novels
  Novels sits beside Books. A web novel (小说) is a serial that its author updates by chapter on the
  platform where it first appeared, 起点 or 晋江 (ADR 0018). Airkino shows its details and its chapter
  list, read through AirMeta, and links each chapter to that platform, where it is read: Airkino gets
  no text. Each platform is an outside source on Admin › Metadata › Sources, on while AirMeta serves it.

  @novels/one-address @domain
  Scenario: A novel has one address on its origin platform
    Given the novel 诡秘之主, number 1010868264 on 起点
    Then its page is /novels/qidian-1010868264 and its media key is qidian:novel:1010868264
    And an address that names no platform Airkino reads, or no novel number, is not found

  @novels/chapters-link-to-platform @domain
  Scenario: A novel's chapters link to its platform
    Given a novel's chapter list from AirMeta
    Then each chapter opens where it is read on the novel's platform
    And a paid chapter on 晋江 opens on 晋江's page for paid chapters

  @novels/novel-page @web
  Scenario: A novel page shows its details and its chapters by volume
    Given a member opens a novel's page
    Then it shows the cover, title, author, status, length, tags, synopsis and the latest chapter with its date
    And the chapters are listed by volume, each marked when it is paid on its platform
    And the member can save the novel to Novels → Saved

  @novels/search @usecase
  Scenario: Searching finds novels on every platform AirMeta serves
    Given AirMeta serves 起点 and 晋江
    When a member searches for a title
    Then the matches from both platforms are listed, each platform's best first
    And a platform that cannot be read now is left out, and the search fails only when none can be read

  @novels/discover-charts @web
  Scenario: Discover opens ranked novels from their platforms
    Given AirMeta serves 起点 and 晋江 charts
    When a member opens Novels → Discover
    Then the available charts show novels in their platform order
    And the member can open a full chart or a novel from its cover

  @novels/discover-filters @web
  Scenario: Discover filters novels by platform and tag
    Given 起点 and 晋江 charts contain novels with tags and DaoSearch is available
    When a member selects a platform and tag in Novels → Discover
    Then only matching novels and their charts are shown
    And opening a full chart keeps the selected filters

  @novels/daosearch-catalogue @web
  Scenario: Discover browses the full novel catalogue by genre
    Given DaoSearch offers novels and genres for 起点
    When a member chooses 起点, switches to the catalogue and chooses a genre in Discover
    Then the page lists novels from that genre in the catalogue
    And it shows the DaoSearch source beside each novel
    And the next page keeps the filters and opens the page announced in its link

  @novels/daosearch-access @usecase
  Scenario: An administrator chooses the source of the novel catalogue
    Given AirMeta offers managed access to DaoSearch
    Then a member can browse without an API key of their own
    When the administrator saves their DaoSearch API key
    Then the catalogue uses the administrator's key
    And removing it returns the catalogue to managed access
    And if no DaoSearch access is available, the original novel charts and chapter lists still work

  @novels/search-palette @web
  Scenario: The search palette finds novels
    Given the search palette is open
    When the member types a title
    Then the novels found are grouped under Novels, and choosing one opens its page
