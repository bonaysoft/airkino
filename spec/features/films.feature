Feature: Films & Series
  Films, series and anime are discovered on the Discover tab of Films & Series, from the catalog's
  charts. Posters carry only the rating and the save mark.

  @films/discover-charts-and-grid @web
  Scenario: Discover shows charts as rails, and becomes a grid once filtered
    Given a member on the Discover tab
    When it opens
    Then it shows the catalog's charts as rails, each with a link to see all of it
    And choosing a filter replaces the rails with one grid of matching titles, kept in the address
    And clearing the filters brings the rails back

  @films/poster-marks @web
  Scenario: A poster carries only the rating and the save mark
    Given any poster in Films & Series
    When it is shown
    Then it has the rating in its bottom-right corner and the save mark, and no other control or progress bar

  @films/rails-scroll-sideways @web
  Scenario: A rail of posters scrolls sideways, and arrows page it
    Given a member on a page with a rail longer than the window, such as Home, Discover or a title page
    When they look at the rail
    Then it shows no scrollbar, and its posters run to the window's edges
    And with a mouse, hovering it shows an arrow on each side that has more to see, and clicking one scrolls about a window's width
    And on a touch screen it shows no arrows and is swiped
