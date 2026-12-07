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

  @calendar/shown-from-kept-dates @api
  Scenario: The calendar shows the dates the instance keeps, with what the library holds now
    Given a member whose saved films and followed series have release and air dates the instance keeps, read once for every member
    When they open the calendar, or switch periods, while the metadata service cannot be reached
    Then every kept date shows, with its time when one is known and whether the library holds it now, in the instance's language
    And the dates are read again later, when the service is back

  @calendar/unavailable-title @unit
  Scenario: A title whose dates cannot be read keeps its last dates and does not hold up the others
    Given the dates of several titles are read again, and one of them can no longer be read
    When they are read
    Then the other titles get their new dates, and the failed one keeps its last known dates until it is tried again later

  @calendar/status @unit
  Scenario: Each date says whether it is in the library or will be fetched
    Given a user who saved a film the library holds, and follows a series they never saved
    And the library holds one aired episode of that series
    When they open the calendar for the month
    Then the film's release and the held episode are marked as in the library
    And the series' other episodes appear, marked as fetched once they air
    And a title whose save mark they removed is not shown

  @calendar/air-time @unit
  Scenario: An episode shows the time it airs
    Given a followed series whose coming episodes' air times are known
    When the calendar shows them
    Then each coming episode shows the time it airs

  @calendar/air-time-unknown @unit
  Scenario: An episode whose air time is unknown still appears on its date
    Given a series whose air times are not known, or cannot be read
    When the member opens the calendar
    Then the episode appears on its air date without a time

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
