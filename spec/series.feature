Feature: Series page
  A series' page shows its artwork and one primary action like a film's, lets a member follow it for
  new seasons, and lists each season episode by episode with where each episode stands.

  @series/seasons @web
  Scenario: Season tabs sum up what the library holds
    Given a series with a season fully in the library, a season partly in it and a season not aired yet
    When a member opens its page
    Then each season's tab says how many episodes it has and how many are in the library, or that it has not aired
    And the chosen season is kept in the address, so opening that address shows the same season

  @series/episode-states @web
  Scenario: Each episode shows where it stands
    Given a season whose episodes are in the library, downloading, asked for, or not aired yet
    When a member opens the season
    Then an episode in the library shows its quality and opens the web player
    And an episode the member may watch while it downloads offers Play now with the download's progress, which plays the download's file
    And an approved episode still waiting shows Queued, and an episode not aired yet shows when it airs

  @series/follow @web
  Scenario: A member follows an airing series for its new seasons
    Given an airing series the member does not follow
    When they choose Follow (追更)
    Then they choose between being told of new seasons, the default, and having them requested
    And the series is followed so, without requesting any season, and Follow shows that it is followed
    And from Follow they can change how it is followed or stop following
    And a series that has ended offers no Follow

  @series/follow-new-seasons @usecase
  Scenario: A followed series' new season is requested or told of
    Given a member follows a series whose aired seasons the follow knows
    When a later season begins airing and the follow is checked
    Then an automatic follow requests that season as the member
    And a follow that tells counts it as new and tells the member once

  @series/watch-progress @api
  Scenario: The series page knows what a member watched and where they stopped
    Given a member who finished some episodes of a series in the library and stopped part way through another, on the web or in a Jellyfin client
    When the series' play state is read
    Then the finished episodes read as watched and the stopped one reads with its place and length
    And the episode they go on with is the one they stopped in

  @series/up-next @domain
  Scenario: A series goes on where the member left off
    Given a member who has played episodes of a series
    Then it goes on with the episode they last played when they did not finish it
    And otherwise with the first unwatched episode after it, in season and episode order
    And before anything was played, or once every later episode is watched, there is nothing to go on with

  @series/resume @web
  Scenario: Episodes show Watched and Resume, and Play goes on where the member left off
    Given a member who finished some episodes of a series and stopped part way through another
    When they open the series
    Then a finished episode shows Watched, and the stopped one shows Resume with the time left
    And Play reads Resume with the season and episode they go on with
    And before they played anything, Play starts the first episode in the library
