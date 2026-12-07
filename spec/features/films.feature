Feature: Films & Series
  Films, series and anime have three tabs in the top bar: Library (what the drive holds),
  Discover (the TMDB catalogue) and Saved (the member's own marks). Posters carry only the
  rating and the save mark.

  @films/library-lists-drive @api
  Scenario: Members list every film and series the drive holds
    Given films and series indexed in an enabled storage, some of them already in the built-in catalog
    When a member lists the library
    Then each title appears once, newest addition first, with the catalog's title, poster, rating and genres when it has them
    And titles held only by a disabled storage are not listed

  @films/library-kind-filter @web
  Scenario: The Library tab lists the drive's titles and filters them by kind
    Given a library with films, series and anime
    When a member opens Films & Series
    Then the Library tab lists every title with a count
    And choosing Films, Series or Anime lists only that kind, and the choice is kept in the address

  @films/library-anime @domain
  Scenario: Anime is animation, apart from films and series
    Given titles whose genres include Animation in any of the catalog's languages
    When the library is filtered by kind
    Then they are listed under Anime and not under Films or Series

  @films/discover-charts-and-grid @web
  Scenario: Discover shows TMDB charts, and becomes a grid once filtered
    Given a member on the Discover tab
    When it opens
    Then it shows TMDB charts as rails, each with a link to see all of it
    And choosing a filter replaces the rails with one grid of matching titles, kept in the address
    And clearing the filters brings the rails back

  @films/saved-want-watched @web
  Scenario: The Saved tab splits want to watch and watched
    Given a member who has saved some titles and watched others
    When they open the Saved tab
    Then want to watch and watched each list their own titles with a count
    And "Only in my library" keeps the titles the drive holds

  @films/poster-marks @web
  Scenario: A poster carries only the rating and the save mark
    Given any poster in Films & Series
    When it is shown
    Then it has the rating flush in the bottom-right corner and the save mark, and no other control or progress bar

  @films/empty-library-discover @web
  Scenario: An empty Films & Series library opens Discover instead
    Given the drive holds no films or series
    When a member opens Films & Series
    Then they are taken to the Discover tab
