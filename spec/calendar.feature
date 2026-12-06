Feature: Calendar
  A user sees when the films and series they saved or follow release, and whether each will be in the library.

  @calendar/library-episodes @web
  Scenario: Upcoming episodes of a saved series appear on their air dates
    Given a user whose library holds a series with an episode airing next month
    When they open the calendar and go to next month
    Then that episode appears on its air date with its season and episode number

  @calendar/filter-kind @web
  Scenario: The calendar filters by kind
    Given a calendar month with films, series and animations
    When the user filters by Movies, Series or Animations
    Then only that kind is shown
    And each filter shows the right count

  @calendar/views @web
  Scenario: Month, week and list views agree
    Given a user viewing the calendar
    When they switch between month, week and list views for the same period
    Then each view shows the same entries
    And Today returns to the current period

  @calendar/own-only @api
  Scenario: The calendar shows only the user's own library
    Given two users with different libraries
    When each opens the calendar
    Then each sees only entries from their own library

  @calendar/large-library @api
  Scenario: A large library still shows its release dates and file availability
    Given a user who saved over a hundred films, including two releasing this month
    And their library holds only one of the two films
    When they open the calendar for that month
    Then both films appear on their release dates with the correct library status

  @calendar/reuse-schedules @api
  Scenario: Changing the calendar period shows current availability without asking any source
    Given a member has saved films whose release dates the instance keeps
    And the library acquires one of those films
    When the member switches to a period containing that film's release
    Then the calendar shows the release as available without reading any outside source

  @calendar/background-refresh @api
  Scenario: The calendar shows while outside sources are away
    Given a member whose saved films and followed series have dates the instance keeps
    When AirMeta and TMDB cannot be reached
    Then the calendar still shows every date it keeps, and the refresher reads them again later

  @calendar/unavailable-title @usecase
  Scenario: A title the metadata provider cannot return does not break the others
    Given the refresher reads several titles, one of which the provider can no longer return
    When it runs
    Then the other titles are read, and the failed one keeps its last known dates

  @calendar/status @usecase
  Scenario: Each date says whether it is in the library or will be fetched
    Given a user who saved a film the library holds, and follows a series they never saved
    And the library holds one aired episode of that series
    When they open the calendar for the month
    Then the film's release and the held episode are marked as in the library
    And the series' other episodes appear, marked as fetched once they air
    And a title whose save mark they removed is not shown

  @calendar/air-time @usecase
  Scenario: An episode shows the time it airs
    Given a followed series whose coming episodes' air times TVmaze knows
    When the refresher reads the series
    Then each coming episode keeps the time it airs, read in one TVmaze request for the series

  @calendar/air-time-unknown @usecase
  Scenario: An episode whose air time is unknown still appears on its date
    Given a series TVmaze does not know, or AirMeta does not list TVmaze or cannot be reached
    When the user opens the calendar
    Then the episode appears on its air date without a time

  @calendar/air-time-cached @usecase
  Scenario: Kept air times are shown without calling TVmaze
    Given episodes whose air times the instance keeps
    When a member opens the calendar
    Then the times are shown without calling TVmaze

  @calendar/refresh-warm @usecase
  Scenario: The card refresher records the dates the calendar shows
    Given saved films and followed or saved series
    When the scheduled refresher reads them
    Then each film keeps its release date, and each series its episodes around today, virtual until held

  @calendar/failed-title-backoff @usecase
  Scenario: A title whose card could not be read is not read again at once
    Given a title the provider could not return
    When the refresher runs again before its retry time
    Then the title is not read again

  @calendar/one-refresh @usecase
  Scenario: One refresher pass runs at a time
    Given a refresher pass is running
    When another pass starts
    Then it reads nothing

  @calendar/language-shared @api
  Scenario: Dates read once serve every member
    Given the refresher read a followed series once
    When members open their calendars
    Then each sees the dates of their own titles without another read, in the instance's language

  @calendar/release-types @api
  Scenario: A film shows each kind of release on its date
    Given a member saved a film whose theatrical, digital and physical release dates the instance keeps
    When they open the calendar for the months of those dates
    Then each release appears on its date, named by its kind

  @calendar/season-finale @api
  Scenario: A season's last episode is marked as the finale
    Given a member follows a series whose season ends this month
    When they open the calendar
    Then the season's last episode is marked as the finale
