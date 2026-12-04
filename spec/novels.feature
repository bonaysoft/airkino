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

  @novels/search-palette @web
  Scenario: The search palette finds novels
    Given the search palette is open
    When the member types a title
    Then the novels found are grouped under Novels, and choosing one opens its page
