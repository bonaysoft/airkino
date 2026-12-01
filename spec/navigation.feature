Feature: Navigation
  The app shell groups first-level pages and gives each one a consistent header.

  @navigation/grouped-sidebar @web
  Scenario: The sidebar groups pages and shows the system group only to administrators
    Given an authenticated administrator and an authenticated regular user
    When each of them opens the app on desktop and on a phone
    Then both see the Discover group (Home, Movies, Series, Animations, Music, Books) and the Mine group (Library, Calendar, Requests, Downloads)
    And only the administrator sees the System group (Downloaders, Storages, Media sources, Indexers)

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
    And the sidebar keeps a single highlighted Library entry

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
