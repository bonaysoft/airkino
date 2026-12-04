Feature: Music
  Music has the same three tabs as Films & Series: Library (what the drive holds), Discover (the
  MusicBrainz and ListenBrainz catalogue) and Saved (the member's liked albums and songs, and the
  playlists synced from their music connectors). An album is got the way a film is: Get it makes a
  request, which fulfils itself, and the album is filed in the library once it downloads (IA D5).
  MusicBrainz is the only catalogue: a music connector such as Netease brings in the member's
  playlists and downloads their songs, and each song is matched to MusicBrainz before it is got,
  so whatever is downloaded is filed in the library under its MusicBrainz album.
  A persistent mini player plays the library's songs while the member moves around the app.

  @music/library-browse @web
  Scenario: Music → Library browses the drive by album, artist and song
    Given albums by an artist in the library
    When a member opens Music
    Then the Library tab shows the albums as square covers with a count
    And Artists lists each artist, and Songs lists every track, the choice kept in the address

  @music/album-auto-library @api
  Scenario: An album that is got is downloaded and filed in the library
    Given a member asked for an album and the request is approved
    When its release downloads
    Then its audio files are filed under Music/Artist/Album (Year), each placed on its MusicBrainz track, and other files are left out
    And the album, its artist and its songs are listed in Music → Library and play from the storage
    And the request is completed

  @music/get-album-plays @e2e
  Scenario: A member gets an album, and it plays from the library once it downloads
    Given an instance with a download node, a storage and an indexer that lists the album
    When a member chooses Get it on the album page
    Then the request is fulfilled on its own, and the album's track is filed in the storage
    And the album page plays it in the mini player, which keeps playing on another page

  @music/album-page @web
  Scenario: An album page plays the album, or gets it when the drive does not hold it
    Given an album in the library and one that is not
    When a member opens each album page
    Then the held album offers Play and Shuffle and shows each held track's quality, and a track the drive does not hold cannot play
    And the other offers Get it, which asks for the album, and then says how far the request has come
    And both list the artist's other albums

  @music/mini-player @web
  Scenario: The mini player stays while the member moves around the app
    Given a member who plays an album from its page
    When they go to another page
    Then the mini player stays at the bottom with the song, and the song keeps playing without reloading
    And next, pause and close work from the bar

  @music/liked-songs-saved @web
  Scenario: A liked song is in Music → Saved
    Given a member on an album page
    When they like a track
    Then Saved → Liked songs lists it, and plays it when the drive holds it

  @music/artist-page @web
  Scenario: An artist page shows their albums in the drive and the rest to get
    Given an artist with albums in the library and others on MusicBrainz
    When a member opens the artist page
    Then it shows who the artist is, their albums in the library, and their other albums and EPs, each once

  @music/charts-through-airmeta @usecase
  Scenario: Music charts read AirMeta
    Given AirMeta lists ListenBrainz
    When a member opens the music charts
    Then ListenBrainz data is read through AirMeta
    And when AirMeta does not list ListenBrainz, it is read from ListenBrainz directly

  @music/artist-profile @api
  Scenario: An artist page shows the artist's photo, a wide photo and their biography
    Given an artist MusicBrainz knows, with a Wikidata link, whom Deezer, fanart.tv and English Wikipedia also know
    When a member opens the artist page
    Then it shows the artist's Deezer photo, their wide fanart.tv photo across the top, and a short biography with a link to the full Wikipedia article

  @music/official-artwork @api
  Scenario: Albums and artists show Deezer's official covers and photos
    Given AirMeta lists Deezer, and Deezer has an album with the same title by the same artist
    When a member browses Music: Library, Discover, Saved, an album or an artist
    Then the album shows Deezer's cover, and an artist in Library shows their Deezer photo
    And the match is kept, so later pages show it without asking Deezer again
    And an album Deezer does not have keeps its Cover Art Archive cover

  @music/artist-profile-partial @api
  Scenario: An artist page without a photo or biography still opens
    Given an artist that Deezer or Wikipedia does not know, or AirMeta cannot be reached
    When a member opens the artist page
    Then the page shows what is known and leaves out the rest, without an error

  @music/synced-playlists @web
  Scenario: Playlists synced from Netease are in Music → Saved
    Given a member whose Netease playlists are synced
    When they open Saved → Playlists
    Then each playlist is listed with its song count and owner, and opens its track list

  @music/playlist-songs-matched @usecase
  Scenario: Songs of a synced playlist are matched to MusicBrainz
    Given a member whose Netease playlists are synced
    When their songs are matched
    Then each song MusicBrainz knows, by title, artist and length, is tied to its MusicBrainz recording and album
    And a live, instrumental or remixed version is only tied to the same kind of version
    And a song MusicBrainz does not know is marked as not found, and is looked up again a week later

  @music/playlist-auto-download-matched @usecase
  Scenario: Automatic download of a playlist gets only the songs matched to MusicBrainz
    Given a synced playlist with songs that are matched and songs that are not
    When the member turns on automatic download
    Then the matched songs are queued, and the others are counted as not matched and are not downloaded
    And a song that is matched later is queued the next time the playlist is checked

  @music/playlist-song-download-matched @usecase
  Scenario: A single song is downloaded only when it is matched to MusicBrainz
    Given a synced playlist song that is not matched to MusicBrainz
    When a member asks to download it
    Then the download is refused, saying the song is not matched to MusicBrainz

  @music/playlist-song-in-library @api
  Scenario: A downloaded playlist song is filed in the library on its MusicBrainz album
    Given a synced playlist song matched to a MusicBrainz album
    When it downloads from Netease
    Then its file is filed under Music/Artist/Album (Year) of that album and placed on its MusicBrainz track
    And the album and the song are listed in Music → Library and play from the storage
    And a song downloaded before it was matched is listed on its MusicBrainz album and track once it is matched, where its file already is

  @music/playlist-unmatched-shown @web
  Scenario: A playlist shows which songs are not matched to MusicBrainz
    Given a synced playlist with a song MusicBrainz does not know
    When a member opens the playlist
    Then that song is marked as not on MusicBrainz and offers no download

  @music/empty-library-discover @web
  Scenario: An empty Music library opens Discover instead
    Given the drive holds no music
    When a member opens Music
    Then they are taken to the Discover tab
