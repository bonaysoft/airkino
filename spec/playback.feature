Feature: Playing
  A file the browser can play opens in a full-screen web player; everything else goes to an
  external player. Where a person stopped, and what they finished, is one play state shared by
  the web player and every Jellyfin client.

  @playback/web-player @web
  Scenario: The web player offers tracks, scrubbing with a preview, and keyboard control
    Given a film in the library whose version the browser plays, with a subtitle file stored next to it
    When a member plays it
    Then it plays full screen with the stored subtitle as a track they can switch, and audio tracks the browser reports
    And until it can play the title's logo art, the one its pages show, pulses over its picture (a spinner when it has none), where its play and seek buttons come once it can
    And its Back returns to the page it was opened from, whose own Back then leaves in one press
    And hovering the scrub bar shows the time and a frame there, and clicking it seeks
    And Space pauses, the arrow keys seek ten seconds, M mutes and C switches subtitles

  @playback/jellyfin-desktop-mpv @web
  Scenario: In Jellyfin Desktop the web player plays every format through mpv
    Given Airkino opened in Jellyfin Desktop, and a film whose version a browser cannot play, with a stored subtitle
    When a member plays it
    Then Jellyfin Desktop's mpv plays the file under the page, with its first audio track, behind the same controls, with no external player needed
    And the title page offers Play for every version, and names Jellyfin Desktop where it would name the browser
    And the controls, keys and saved place work as in a browser, and the stored subtitle is drawn by the page
    And the scrub preview shows the time without a frame, and nothing drawn before, by the page or by mpv for an earlier title, stays over the video
    And there is no picture in picture or casting, and leaving stops mpv

  @playback/keyboard @domain
  Scenario: The player's keys map to its commands
    Given the web player
    When a key is pressed
    Then Space or K plays and pauses, the arrows or J and L seek ten seconds, up and down change the volume, M mutes, F goes full screen, C switches subtitles, N plays the next episode and S skips the intro
    And the digits 0 to 9 jump to that tenth of the title, and > and < play faster or slower
    And a key pressed with Command, Control or Alt does nothing

  @playback/speed @web
  Scenario: The web player plays slower or faster
    Given a film playing in the web player
    When the member picks a speed from half to double in the player's settings, or presses > or <
    Then the film plays at that speed and the control bar shows it

  @playback/remember-preferences @web
  Scenario: The web player remembers how the member likes to watch
    Given a member who changed the volume, muted, picked a speed, chose a subtitle language or turned subtitles off, and set the subtitle size
    When they play another title in the same browser
    Then it starts with the same volume, mute, speed and subtitle size
    And it picks a stored subtitle in the language they chose, or none when they turned subtitles off

  @playback/subtitle-style @web
  Scenario: Subtitles can be made larger or smaller and stay readable everywhere
    Given a film playing with a subtitle on
    When the member sets the subtitle size to small, medium or large
    Then the lines are drawn at that size above the controls
    And in picture in picture, and in the phone's own full screen, the browser shows the same subtitle

  @playback/touch @web
  Scenario: On a touch screen the player answers taps the way phone players do
    Given the web player on a phone or tablet
    When the member taps the picture
    Then the controls show or hide, and playback does not pause
    And a double tap on the left or right side seeks ten seconds back or forward, with a mark showing which way
    And taps and clicks on the control bar and panels, between their buttons included, touch only the controls, never the picture

  @playback/media-session @web
  Scenario: The system's media controls show and steer what is playing
    Given a film or episode playing in the web player
    When the member uses the lock screen, the notification or the keyboard's media keys
    Then they show the title and its artwork, and play, pause, seek ten seconds and jump to the next episode

  @playback/remote-playback @web
  Scenario: A browser that can send video to a TV offers it
    Given a browser that reports an AirPlay or remote playback device
    When the member opens the player
    Then a button sends the video to that device

  @playback/retry @web
  Scenario: A title that stops playing can be retried where it stopped
    Given a film whose stream fails while playing
    When the player says it cannot play
    Then Retry loads the stream again and goes on from where it stopped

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
