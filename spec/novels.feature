Feature: Novels
  Novels sits beside Books. A web novel (小说) is a serial that its author updates by chapter on the
  platform where it first appeared, 起点 or 晋江 (ADR 0018). AirMeta supplies the catalogue,
  details and chapter lists. Readers open chapters on their original platforms.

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
  Scenario: Searching uses the AirMeta novel catalogue
    Given AirMeta advertises its novel catalogue
    When a member searches for a title
    Then the matches come from AirMeta
    And an empty result or an error never causes a search on the original platforms

  @novels/discover-charts @web
  Scenario: Discover opens ranked novels from their platforms
    Given AirMeta serves 起点 and 晋江 charts
    When a member opens Novels → Discover
    Then the available charts show novels in their platform order
    And the member can open a full chart or a novel from its cover

  @novels/discover-filters @web
  Scenario: Discover filters novels by platform and tag
    Given 起点 and 晋江 charts contain novels with tags and AirMeta serves them
    When a member selects a platform and tag in Novels → Discover
    Then only matching novels and their charts are shown
    And opening a full chart keeps the selected filters

  @novels/airmeta-catalogue @web
  Scenario: Discover browses the novel catalogue by genre
    Given AirMeta offers novels and genres for 起点
    When a member chooses 起点, switches to the catalogue and chooses a genre in Discover
    Then the page lists novels from that genre in the catalogue
    And it shows the publishing platform beside each novel
    And the next page keeps the filters and opens the page announced in its link

  @novels/airmeta-access @usecase
  Scenario: AirMeta is the only source of novel metadata
    Given AirMeta advertises its novel catalogue
    Then a member can browse without configuring a provider or API key
    And when AirMeta does not advertise the catalogue, the catalogue is unavailable

  @novels/visibility @web
  Scenario: The novel entry is visible when AirMeta advertises its catalogue
    Given AirMeta does not advertise its novel catalogue
    Then the sidebar and search palette omit the novel entry
    When AirMeta advertises its novel catalogue
    Then the sidebar and search palette show the novel entry

  @novels/search-palette @web
  Scenario: The search palette finds novels
    Given the search palette is open
    When the member types a title
    Then the novels found are grouped under Novels, and choosing one opens its page

  @novels/follow-new-chapters @usecase
  Scenario: Following a serializing novel tells of its new chapters, once per check
    Given AirMeta serves the novel catalogue, and a member follows a serializing novel, and the check has seen its newest chapter
    When the check runs again within the hour
    Then the novel is not read again
    When the check runs an hour later and three chapters have appeared
    Then its chapter directory is read with the other due novels' in one AirMeta batch, and its status from AirMeta
    And the novel's followers are told once, naming the newest chapter and that three are new, with a link to the novel's page
    And each follow counts three new chapters until its member opens the novel
    And a check that finds no new chapter tells nobody
    And while the AirMeta novel catalogue is unavailable, the check reads nothing

  @novels/follow-ends-when-finished @usecase
  Scenario: A novel turning finished is told once and ends its follows
    Given a member follows a serializing novel
    When the check finds the novel finished
    Then its followers are told once that it is finished
    And their follows end, and later checks no longer read the novel
    And a finished novel cannot be followed
    And a web novel is only ever followed to be told, never to have it requested

  @novels/following-view @web
  Scenario: Novels › Saved lists the followed novels with their new chapters
    Given a member follows novels
    When they open Novels › Saved and choose Following
    Then each followed novel shows its new chapters, and one whose follow ended shows that it is finished
    And stopping a follow there removes it from the list
    And a novel page offers Follow while the novel is serializing, and Following once followed
    And while the AirMeta novel catalogue is unavailable, neither Follow nor the Following view shows
