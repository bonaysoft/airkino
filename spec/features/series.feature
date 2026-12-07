Feature: Series
  A series is held season by season and episode by episode, and a member goes on with it where
  they left off.

  @series/seasons @web
  Scenario: Season tabs sum up what the library holds
    Given a series with a season fully in the library, a season partly in it and a season not aired yet
    When a member opens its page
    Then each season's tab says how many episodes it has and how many are in the library, or that it has not aired
    And the chosen season is kept in the address, so opening that address shows the same season

  @series/episode-states @web
  Scenario: Each episode offers what its state allows
    Given a season whose episodes are in the library, downloading, asked for, or not aired yet
    When a member opens the season
    Then an episode in the library shows its quality and opens the web player
    And an episode the member may watch while it downloads offers Play now with the download's progress
    And an approved episode still waiting shows Queued, and an episode not aired yet shows when it airs

  @series/up-next @unit
  Scenario: A series goes on where the member left off
    Given a member who has played episodes of a series
    Then it goes on with the episode they last played when they did not finish it
    And otherwise with the first unwatched episode after it, in season and episode order
    And before anything was played, or once every later episode is watched, there is nothing to go on with
