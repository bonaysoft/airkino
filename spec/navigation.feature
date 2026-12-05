Feature: Navigation
  The app shell's rail lists first-level pages by media kind, and each page has a consistent header.

  @navigation/rail @web
  Scenario: The rail lists content first and shows the Admin group only to administrators
    Given an authenticated administrator and an authenticated regular user
    When each of them opens the app on desktop and on a phone
    Then both see the content items without a group label (Home, Films & Series, Music, Books, Novels) and the Mine group (Requests, Calendar, Playlists)
    And only the administrator sees the Admin group (Overview, Request approvals, Storages, Downloads, Indexing, Metadata, Users, Notifications, License)
    And the item for the open page is highlighted, telling Requests and Request approvals apart

  @navigation/media-rails @web
  Scenario: A rail of posters scrolls sideways without a scrollbar, and arrows page it
    Given a member on a page with a rail longer than the window, such as Home, Discover or a title page
    When they look at the rail
    Then it shows no scrollbar, and its posters run to the window's edges
    And with a mouse, hovering it shows an arrow on each side that has more to see, and clicking one scrolls about a window's width
    And on a touch screen it shows no arrows and is swiped

  @navigation/activity @web
  Scenario: The top bar shows activity only while something downloads
    Given a member with no running download
    When they open a page
    Then the top bar shows no activity indicator
    And once a download runs, the indicator says how many are downloading and opens the activity panel, which links to My requests

  @navigation/search-tasks @web
  Scenario: Search tasks are accessible from each signed-in browsing top bar
    Given a member has no search tasks
    When they visit the home, library, detail, and management views
    Then each top bar shows a single Search tasks button
    And the button opens a panel with the empty state

  @navigation/library-tabs @web
  Scenario: Saved collections live under each media kind
    Given a user with an old Library link
    When they open the Library address for Film & TV, Music or Books
    Then they land on the Saved tab of Films & Series, Music or Books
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
    When they use the primary action in the header of Indexers
    Then the existing create flow opens
