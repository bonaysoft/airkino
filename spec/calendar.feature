Feature: Calendar
  A user sees when the films and series in their own library release.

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

  @calendar/unavailable-title @usecase
  Scenario: A title the metadata provider cannot return does not break the calendar
    Given a user whose library holds a title the metadata provider can no longer return
    And other titles with release or air dates in the month
    When they open the calendar for that month
    Then the other titles appear on their dates and the unavailable title is left out
