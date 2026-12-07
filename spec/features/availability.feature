Feature: Availability
  Members see whether a film, series, season or episode is in the drive, on its way, or
  requested, and play it from the web without owning the download.

  @availability/title-state @unit
  Scenario: A member sees where titles stand and plays what the drive holds
    Given the media index holds a film archived by any user of the instance
    When a member asks for the availability of several titles in one call
    Then each title answers available, downloading, requested or none, most advanced first
    And the member plays the indexed film from a short-lived storage link

  @availability/play-requested-download @unit
  Scenario: A requester plays the download that fulfils their request while it runs
    Given an administrator fulfils a member's request with a download that is still running
    When the requester opens the title
    Then the download is playable for them and streams while it downloads
    And other members see it downloading but cannot play it until it is in the drive

  @availability/season-episodes @unit
  Scenario: A season shows each episode's state
    Given some episodes of a season are in the drive and a download holds others
    When a member opens the season
    Then each listed episode carries its own state and how to play it
    And every other episode carries the season's fallback state
