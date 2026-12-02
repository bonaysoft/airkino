Feature: Navigation
  The app shell's rail lists first-level pages by media kind, and each page has a consistent header.

  @navigation/rail @web
  Scenario: The rail lists content first and shows the Admin group only to administrators
    Given an authenticated administrator and an authenticated regular user
    When each of them opens the app on desktop and on a phone
    Then both see the content items without a group label (Home, Films & Series, Music, Books) and the Mine group (Playlists, Calendar, My requests)
    And only the administrator sees the Admin group (Overview, Request approvals, Storages, Downloads, Indexing, Metadata)
    And the item for the open page is highlighted, telling My requests and Request approvals apart

  @navigation/activity @web
  Scenario: The top bar shows activity only while something downloads
    Given a member with no running download
    When they open a page
    Then the top bar shows no activity indicator
    And once a download runs, the indicator says how many are downloading and opens the downloads

  @navigation/discover-header @web
  Scenario: Browsing filters live in the page header
    Given a user on the Movies page
    When they change a filter in the header toolbar
    Then the grid and the result count in the header update
    And resetting the filters restores the defaults

  @navigation/library-tabs @web
  Scenario: The library switches collections from its header
    Given a user on the Library page
    When they switch between Film & TV, Music and Books in the header
    Then the address and the shown collection change together
    And the rail keeps a single highlighted entry

  @navigation/downloads-header @web
  Scenario: The downloads header summarises and filters tasks
    Given a user with active, completed and failed downloads
    When they open Downloads
    Then the header shows how many tasks are active and the current speed
    And each status filter shows its count and narrows the list
    And clearing completed removes the completed tasks

  @navigation/admin-actions @web
  Scenario: System pages put their primary action in the header
    Given an authenticated administrator
    When they use the primary action in the header of Media sources or Indexers
    Then the existing create flow opens
