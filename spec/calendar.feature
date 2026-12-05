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
  Scenario: Changing the calendar period reuses schedules and shows current availability
    Given a member has opened the calendar for their saved films
    And the library acquires one of those films
    When the member switches to a period containing that film's release
    Then the calendar shows the release as available without waiting for the metadata provider again

  @calendar/background-refresh @api
  Scenario: The calendar stays available while a schedule is refreshed
    Given a member has previously viewed a release whose schedule is due for a refresh
    When they open its calendar period and the metadata source is slow
    Then the last known release date is shown immediately
    And the revised date is shown after the refresh completes

  @calendar/unavailable-title @usecase
  Scenario: A title the metadata provider cannot return does not break the calendar
    Given a user whose library holds a title the metadata provider can no longer return
    And other titles with release or air dates in the month
    When they open the calendar for that month
    Then the other titles appear on their dates and the unavailable title is left out

  @calendar/status @usecase
  Scenario: Each date says whether it is in the library or will be fetched
    Given a user who saved a film the library holds, and follows a season of a series they never saved
    And the library holds one aired episode of that season
    When they open the calendar for the month
    Then the film's release and the held episode are marked as in the library
    And the season's other episodes appear, marked as fetched once they air
    And a title whose save mark they removed is not shown

  @calendar/air-time @api
  Scenario: An episode shows the time it airs
    Given a user whose library holds a series with an episode airing this month, whose air time TVmaze knows
    When they open the calendar
    Then that episode shows the time it airs, in the user's own time zone

  @calendar/air-time-unknown @usecase
  Scenario: An episode whose air time is unknown still appears on its date
    Given a series TVmaze does not know, or AirMeta does not list TVmaze or cannot be reached
    When the user opens the calendar
    Then the episode appears on its air date without a time

  @calendar/air-time-cached @usecase
  Scenario: Cached schedules reuse TVmaze air times without calling TVmaze again
    Given a user has opened the calendar for a series whose air times TVmaze knows
    When they open another period in the same quarter
    Then the cached episode air times are shown without calling TVmaze again

  @calendar/refresh-warm @usecase
  Scenario: Scheduled metadata refresh warms calendar schedules ahead of page loads
    Given a library with saved films and followed series
    When the scheduled metadata refresh runs
    Then their calendar schedules and air times are stored for the calendar to reuse

  @calendar/failed-title-backoff @usecase
  Scenario: A title whose schedule could not be read is not asked for on every view
    Given a title whose schedule the metadata provider could not return
    When the calendar is opened again before its retry time
    Then the title is not read again
    And the rest of the calendar shows as usual

  @calendar/one-refresh @api
  Scenario: Browsing many months refreshes each schedule once
    Given a library whose schedules need refreshing
    When a member opens several months in quick succession
    Then each schedule is refreshed at most once
    And every month shows what the instance already has without waiting

  @calendar/language-shared @usecase
  Scenario: A schedule read once serves every language
    Given a schedule read while browsing in one language
    When another member opens the calendar in another language
    Then the schedule is not read again
    And titles show in that member's language
