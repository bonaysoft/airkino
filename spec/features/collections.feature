Feature: Collections
  Collections are the built-in Jellyfin server's BoxSets, shared by every member and every
  Jellyfin client: TMDB film series (Dune), smart collections the system keeps (Top rated,
  Recently added), and ones made in a Jellyfin client. They appear as the Collections view of
  Films & Series → Library, as a series row on a title page, on a collection page, and as
  Home's Top rated row.

  @collections/system-rebuilt @api
  Scenario: The system keeps film series and smart collections, and Jellyfin clients see them
    Given two films of one TMDB series and a highly rated film in the library
    When the scheduled job rebuilds the collections
    Then members list the film series and the Top rated and Recently added smart collections
    And a Jellyfin client lists the same collections

  @collections/library-view @web
  Scenario: The Collections view of the library lists series and smart collections
    Given the system keeps a film series and smart collections
    When a member chooses Collections in Films & Series → Library
    Then smart collections show a mosaic of their first posters and say they are automatic
    And a film series shows its poster and how many of its parts the library holds, and opens its page

  @collections/parts-in-order @unit
  Scenario: A film series' page lists every part in order with what the library holds
    Given a TMDB film series of three parts, one in the library, one released and one not released yet
    When a member opens the series' page
    Then the parts are listed oldest first, marked as in the library, missing, or released on a date

  @collections/get-missing @web
  Scenario: The missing parts of a series can be got from its page
    Given a film series with parts the library does not hold
    When a member chooses "Get the missing ones", or Request beside one part
    Then a request is made for each missing released part, and the page says they are on the way

  @collections/title-series-row @web
  Scenario: A film's page shows its series and links to the series' page
    Given a film that belongs to a TMDB film series
    When a member opens the film's page
    Then a row names the series with how many parts it has, and "View collection" opens the series' page

  @collections/top-rated-empty @api
  Scenario: Top rated is empty when the library has no highly rated titles
    Given a new instance with an empty library
    When a member reads the Top rated collection
    Then it contains no titles and loads successfully

  @collections/home-without-top-rated @e2e
  Scenario: Home opens with no Top rated row in an empty library
    Given an administrator with a new library
    When they open Home
    Then the Top rated section is absent and its collection loads successfully
