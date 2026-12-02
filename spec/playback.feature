Feature: Playing
  A file the browser can play opens in a full-screen web player; everything else goes to an
  external player. Where a person stopped, and what they finished, is one play state shared by
  the web player and every Jellyfin client.

  @playback/web-player @web
  Scenario: The web player offers tracks, scrubbing with a preview, and keyboard control
    Given a film in the library whose version the browser plays, with a subtitle file stored next to it
    When a member plays it
    Then it plays full screen with the stored subtitle as a track they can switch, and audio tracks the browser reports
    And hovering the scrub bar shows the time and a frame there, and clicking it seeks
    And Space pauses, the arrow keys seek ten seconds, M mutes and C switches subtitles

  @playback/keyboard @domain
  Scenario: The player's keys map to its commands
    Given the web player
    When a key is pressed
    Then Space or K plays and pauses, the arrows or J and L seek ten seconds, up and down change the volume, M mutes, F goes full screen, C switches subtitles, N plays the next episode and S skips the intro
    And a key pressed with Command, Control or Alt does nothing

  @playback/next-episode @web
  Scenario: The next episode follows at the credits, and its countdown can be cancelled
    Given an episode whose next episode is in the library
    When the credits begin, or half a minute before the end without credits markers
    Then a card offers the next episode and counts down to playing it
    And Watch credits cancels the countdown, while Play now plays it at once

  @playback/skip-intro @web
  Scenario: Skip intro shows while the opening plays, when the media server has markers
    Given an episode with an opening marker
    When the opening plays
    Then Skip intro shows and jumps to the end of the opening
    And without markers there is no Skip intro

  @playback/play-while-downloading @web
  Scenario: A title on its way plays in the same player, marked as arriving
    Given a film downloading for the member who may watch it
    When they play it
    Then the web player shows how far it has arrived, and buffered stretches in amber

  @playback/player-switch @web
  Scenario: The player switch changes what Play does and is remembered
    Given a film in the library whose version the browser plays
    When a member picks Infuse in the menu beside Play
    Then the primary action becomes Play in Infuse, opening Infuse on a play address
    And the choice is saved for them, so the next title page opens with Infuse
    And a version the browser cannot play shows the browser entry as not supported and falls back to IINA

  @playback/external-player-urls @domain
  Scenario: Each external player opens through its documented URL scheme
    Given a play address
    When it is handed to a player
    Then IINA opens iina://open?url=, Infuse opens infuse://x-callback-url/play?url= with the resume position
    And VLC opens vlc-x-callback://x-callback-url/stream?url= on iPhone and iPad, and has no URL on the desktop

  @playback/resume @web
  Scenario: A title half watched resumes, with the time left on the title page
    Given a member who stopped a film part way, on the web or in a Jellyfin client
    When they open its page
    Then the primary action is Resume with the time left
    And the web player starts where they stopped

  @playback/shared-progress @api
  Scenario: The web player and Jellyfin clients share one place in a title
    Given a film in the library
    When a member stops it part way in the web player
    Then a Jellyfin client resumes it there
    And where a Jellyfin client stops is where the web resumes

  @playback/progress-rules @domain
  Scenario: Past nine tenths a title counts as watched, as in Jellyfin
    Given a title with a known length
    When the player reports a position past nine tenths of it
    Then the title is marked played, and a stop there starts it over next time
    And a series counts as watched when the series is marked or every catalogued episode is played

  @playback/watched-sync @api
  Scenario: Watched is one mark for the library and Jellyfin clients
    Given a film in the library
    When a member finishes it in a Jellyfin client
    Then the library lists it as watched
    And marking it unwatched on the web marks it unplayed for Jellyfin clients, and marking it watched marks it played

  @playback/watched-reconcile @domain
  Scenario: The newer of the library mark and the play state wins
    Given a library mark and a play state that disagree
    When the library is read
    Then a play state changed after the library mark updates it, and an older one is left alone

  @playback/subtitles-as-webvtt @domain
  Scenario: Stored subtitles are served as WebVTT
    Given SubRip, WebVTT and ASS subtitle files
    When the browser asks for one
    Then it receives WebVTT with the same cues, ASS without its styling
