Feature: Novels
  Novels sits beside Books. A web novel (小说) is a serial that its author updates by chapter on the
  platform where it first appeared, 起点 or 晋江 (ADR 0018). DaoSearch supplies discovery, search,
  and details. AirMeta supplies the chapter lists from their original platforms, where they are read.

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
  Scenario: Searching uses only DaoSearch
    Given an administrator has enabled DaoSearch
    When a member searches for a title
    Then the matches come from DaoSearch
    And an empty result or an error never causes a search on the original platforms

  @novels/discover-charts @web
  Scenario: Discover opens ranked novels from their platforms
    Given DaoSearch serves 起点 and 晋江 charts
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
    Given AirMeta lists DaoSearch as a mirrored provider
    And DaoSearch is off by default
    When the administrator turns it on without a key
    Then a member can browse through the AirMeta DaoSearch mirror
    When the administrator saves their DaoSearch API key
    Then the catalogue connects directly to DaoSearch with the administrator's key
    And removing it returns the catalogue to proxy access
    And when AirMeta no longer lists DaoSearch, the saved switch stays on and members cannot open the catalogue
    And original platforms only supply chapter lists

  @novels/visibility @web
  Scenario: The novel entry is only visible when DaoSearch is enabled
    Given DaoSearch is off by default
    Then the sidebar and search palette omit the novel entry
    When the administrator enables DaoSearch
    Then the sidebar and search palette show the novel entry

  @novels/search-palette @web
  Scenario: The search palette finds novels
    Given the search palette is open
    When the member types a title
    Then the novels found are grouped under Novels, and choosing one opens its page

  @novels/follow-new-chapters @usecase
  Scenario: Following a serializing novel tells of its new chapters, once per check
    Given DaoSearch is on, and a member follows a serializing novel, and the check has seen its newest chapter
    When the check runs again within the hour
    Then the novel is not read again
    When the check runs an hour later and three chapters have appeared
    Then its chapter directory is read with the other due novels' in one AirMeta batch, and its status from DaoSearch
    And the novel's followers are told once, naming the newest chapter and that three are new, with a link to the novel's page
    And each follow counts three new chapters until its member opens the novel
    And a check that finds no new chapter tells nobody
    And while DaoSearch is off, the check reads nothing

  @novels/follow-ends-when-finished @usecase
  Scenario: A novel turning finished is told once and ends its follows
    Given a member follows a serializing novel
    When the check finds the novel finished
    Then its followers are told once that it is finished
    And their follows end, and later checks no longer read the novel
    And a finished novel cannot be followed

  @novels/following-view @web
  Scenario: Novels › Saved lists the followed novels with their new chapters
    Given a member follows novels
    When they open Novels › Saved and choose Following
    Then each followed novel shows its new chapters, and one whose follow ended shows that it is finished
    And stopping a follow there removes it from the list
    And a novel page offers Follow while the novel is serializing, and Following once followed
    And while DaoSearch is off, neither Follow nor the Following view shows
