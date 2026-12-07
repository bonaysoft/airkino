Feature: Saved
  Each member keeps their own marks on works: want to watch, watched and liked. Each kind's Saved
  tab lists them, whether or not the library holds the work.

  @saved/marks @web
  Scenario: The save mark switches between want to watch, watched and unsaved
    Given a film the member has not saved
    When they mark it want to watch, then watched, then remove the mark
    Then the mark shows each state, and their Saved list follows it

  @saved/card-mark @web
  Scenario: Every work's card carries the same save mark
    Given cards of films, series, books and albums, on any artwork
    When a member points at a card
    Then the same light mark shows top-right, an empty bookmark until the work is saved, and stays once it is
    And a film or series offers want to watch and watched, a book want to read and read, and an album is saved with one click
    And a work's page shows the same icons for the same mark

  @saved/want-and-watched-tabs @web
  Scenario: The Saved tab splits want to watch and watched
    Given a member who has saved some titles and watched others
    When they open the Saved tab
    Then want to watch and watched each list their own titles with a count
    And "Only in my library" keeps the titles the drive holds

  @saved/one-list-every-kind @api
  Scenario: The saved list is one list for every kind
    Given a member saved a film, an album and a book, and the library holds none of them
    When they open Saved for films, music and books
    Then each kind's Saved lists its work with its title and artwork
