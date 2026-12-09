Feature: Subtitles
  Airtrove finds Chinese subtitles for what the library holds, fits them to its files and offers
  them to every player. Administrators set the rules on Admin › Metadata › Subtitles.

  @subtitles/fetched-for-new-films @unit
  Scenario: A newly indexed film gets a Simplified Chinese subtitle on its own, selectable in players
    Given an administrator who turned on a subtitle source
    When a film is indexed and the subtitle search runs
    Then the best Simplified Chinese subtitle is fetched and stored
    And Jellyfin clients and the web player list it as a subtitle to choose

  @subtitles/timings-fitted @unit
  Scenario: A fetched subtitle's timings are fitted to the library's version
    Given automatic timing is on and a subtitle timed for another release of the film
    When the subtitle is fetched
    Then it is shifted and, for another frame rate, stretched to match a subtitle timed for the library's release
    And without such a subtitle only a frame-rate mismatch the film's runtime shows is corrected

  @subtitles/missing-looked-for-again @unit
  Scenario: A film without a Chinese subtitle is looked for again at the chosen frequency
    Given subtitles are looked for daily for at most 30 days
    When no source has a Chinese subtitle for a film
    Then it is looked for again the next day, until 30 days after its first search
    And Admin › Metadata › Subtitles lists it among the films and episodes still missing one

  @subtitles/machine-translation-fills-in @unit
  Scenario: Machine translation fills in until a human subtitle turns up
    Given an administrator who turned on machine translation with an OpenAI-compatible service
    When no source has a Chinese subtitle for a film, but there is an English one
    Then the English subtitle is translated into Chinese and labelled "机翻"
    And once a human Chinese subtitle is found it replaces the translation

  @subtitles/session-renewed @unit
  Scenario: A session a subtitle site has let expire is renewed on its own
    Given a subtitle site whose session has expired since it was signed in to
    When the next subtitle is fetched from it
    Then the source signs in again and fetches it, without an administrator doing anything

  @subtitles/release-subfolder @api
  Scenario: A release that keeps its subtitles in a subfolder offers them to its players
    Given a film whose release keeps its subtitles in a subfolder beside it
    When the library is scanned
    Then each of those subtitles is listed for the film, with the language its name gives
    And the player can ask for any of them

  @subtitles/encoded-text @unit
  Scenario: A subtitle saved in a Chinese encoding plays as its text
    Given a subtitle file saved in GB18030, UTF-16 or UTF-8
    When a player asks for it as WebVTT
    Then it receives the same lines as text, never as symbols

  @subtitles/coverage-counts @api
  Scenario: Coverage counts the Chinese subtitles the library already holds
    Given a film whose release already carries a Chinese subtitle, and one that carries none
    When an administrator reads the coverage
    Then the first counts as having a Chinese subtitle and the second as missing one

  @subtitles/no-source-needed @unit
  Scenario: Nothing is recorded as missing while no subtitle source is on
    Given an administrator who turned no subtitle source on
    When the subtitle search runs
    Then no film is looked at and none is recorded as missing
    And asking to look for all of them again says a source is needed first

  @subtitles/credentials-checked @unit
  Scenario: A subtitle site is kept only once it accepts the credentials given for it
    Given an administrator entering an API key and an account for a subtitle site
    When the credentials are saved
    Then the site itself is asked whether it accepts them
    And credentials it refuses are not saved, and the refusal is shown instead
    And credentials it accepts but has no downloads left today are saved, marked until the downloads reset

  @subtitles/coverage-shown @web
  Scenario: Admin › Metadata › Subtitles shows how much of the library has Chinese subtitles
    Given a library where some films have Chinese subtitles and some do not
    When an administrator opens Admin › Metadata › Subtitles
    Then it shows the share of films and episodes with Chinese subtitles and the ones still missing
    And the rules, automatic timing and machine translation can be changed there

  @subtitles/served-to-browsers @unit
  Scenario: Every stored subtitle plays in the browser
    Given SubRip, WebVTT and ASS subtitle files
    When the browser asks for one
    Then it receives one it can show, with the same cues, an ASS one without its styling
