Feature: Background tasks
  Airtrove keeps its library, metadata and subscriptions up to date on a schedule.
  Administrators follow these tasks on Admin › Background tasks and run them by hand.

  @background-tasks/run-by-hand @e2e
  Scenario: An administrator runs a scheduled task by hand without moving its schedule
    Given an administrator on Admin › Background tasks
    When they run a task that is neither waiting nor running
    Then its latest result shows a manual run, and its next scheduled run stays where it was

  @background-tasks/follow-up-work-retried @unit
  Scenario: Work that follows a change is retried later without undoing the change
    Given a change, such as a removed member, that two pieces of follow-up work react to, the first of which fails
    When the change is made
    Then the change stands and the second piece of work runs
    And the failed one is run again later until it succeeds
