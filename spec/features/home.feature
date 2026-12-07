Feature: Home
  Home is where a member picks up what they were watching and sees what the drive gained:
  the stage, Continue watching, My requests on the way, Recently added, Top rated (the smart
  collection), Trending from TMDB, popular albums and trending books. Rows with nothing in them are left out.

  @home/continue-stage @web
  Scenario: With a place saved, the stage is the title played last and the time left in it
    Given a member stopped partway through an episode, most recently of anything
    When they open Home
    Then the stage shows that series with the season, episode and episode name, how far they are, and Resume with the time left
    And Resume opens the player at that episode

  @home/hero-logo-language @web
  Scenario: The stage names the title and episode in the reader's language
    Given a member whose display language, or else interface language, is Chinese
    When the title on the stage has a Chinese logo on TMDB
    Then the stage shows that logo, the Chinese title and the episode's Chinese name
    And a title with no logo in that language shows its original-language logo, and English only after that

  @home/continue-resumes @web
  Scenario: A Continue watching card opens the title, and its play button resumes in the player
    Given a member stopped partway through a film and an episode
    When they open Home
    Then Continue watching shows both as landscape cards with their progress and the time left
    And clicking a card opens that film's or series' page
    And clicking the card's play button opens the web player for that film or episode, which resumes where they stopped

  @home/continue-watching @api
  Scenario: Continue watching reads the shared play state, one entry a series
    Given a member stopped partway through a film on the web and played two episodes of a series
    When Home lists Continue watching
    Then it lists the film and the series once, at the episode played last, most recently played first
    And a finished title, or one stopped in its first half minute, is left out

  @home/recently-added @web
  Scenario: Recently added says when a title arrived, and which episodes a series gained
    Given the drive's newest additions are a film added today and a series that gained episodes
    When a member opens Home
    Then the film reads "Today" and the series reads "Season 2 · 3 new episodes"

  @home/new-episodes @domain
  Scenario: A series' latest batch of episodes is counted in its newest season
    Given a series with files indexed over time
    When its newest file arrived more than a week after some of its others
    Then it gained the episodes of the newest file's season indexed within a week of that file
    And a series whose files all arrived within a week counts as added whole

  @home/top-rated-collection @web
  Scenario: Top rated is the smart collection of the library's best rated titles
    Given the system keeps the Top rated smart collection
    When a member opens Home
    Then Top rated lists that collection's titles in its order, with a link to every collection

  @home/discovery-rows @web
  Scenario: Popular albums and trending books follow trending films and series
    Given the Deezer top albums and Open Library weekly trending books charts contain entries
    When a member opens Home
    Then popular albums appear below Trending, followed by trending books
    And each card links to its title and each row links to its chart in Discover
