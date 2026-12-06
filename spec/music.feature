Feature: Music
  Music has the same three tabs as Films & Series: Library (what the drive holds), Discover (the
  MusicBrainz and ListenBrainz catalogue) and Saved (the member's liked albums and songs, and the
  playlists synced from their music connectors). MusicBrainz is the only catalogue (ADR 0016): a
  member gets an album, a song or an artist's albums by requesting it, the way a film is got, and
  the request fulfils itself from the indexers and the music sources. A music connector such as
  Netease only imports the member's playlists; songs are fetched from the instance's music sources,
  music service accounts the administrator signs in once, and whatever is downloaded is filed in
  the library under its MusicBrainz album (IA D5).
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
    When a member chooses Request on the album page
    Then the request is fulfilled on its own, and the album's track is filed in the storage
    And the album page plays it in the mini player, which keeps playing on another page

  @music/album-page @web
  Scenario: An album page plays the album, or gets it when the drive does not hold it
    Given an album in the library and one that is not
    When a member opens each album page
    Then the held album offers Play and Shuffle and shows each held track's quality, and a track the drive does not hold cannot play
    And the other offers Request, which asks for the album, and then says how far the request has come, to every member
    And both list the artist's other albums

  @music/album-page-tracks-after @web
  Scenario: An album and its tracks arrive together
    Given AirMeta knows the album and its preferred edition
    When a member opens its album page
    Then the cover, title, artist, year and tracks show from one detail request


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
  Scenario: An artist page shows their whole discography, by kind
    Given an artist whose official releases include studio albums, singles and EPs, compilations, live albums, soundtracks or remixes, and releases led by another artist
    When a member opens the artist page
    Then it shows who the artist is, their most listened songs, their essential albums, and then Albums, Singles & EPs, Compilations, Live, Soundtracks, remixes and more, and Appears on, each leaving out a kind they have none of
    And each release is listed once, with how many of its tracks the library holds
    And the list can be narrowed to the releases held or missing, and opening a release's row shows its tracks

  @music/charts-through-airmeta @usecase
  Scenario: ListenBrainz charts are available through AirMeta
    Given AirMeta serves the composed ListenBrainz chart
    When a member opens a ListenBrainz chart
    Then Airkino reads the composed chart from AirMeta's /v1/charts endpoint

  @music/artist-profile @api
  Scenario: An artist page shows the artist's photo, a wide photo and their biography
    Given an artist MusicBrainz knows, with a Wikidata link, whom Deezer, fanart.tv and English Wikipedia also know
    When a member opens the artist page
    Then it shows the artist's Deezer photo, their wide fanart.tv photo across the top, and a short biography with a link to the full Wikipedia article

  @music/artist-discography @api
  Scenario: An artist page loads the whole discography and covers together
    Given AirMeta knows the artist's whole official discography
    When a member opens the artist page
    Then one discography request returns every release with its kind, its listen count and its available cover
    And a missing cover uses Cover Art Archive and then the album placeholder
    And a busy response from AirMeta shows the metadata busy error

  @music/artist-top-songs @api
  Scenario: An artist page lists the artist's most listened songs
    Given AirMeta ranks the artist's songs by listens
    When a member opens the artist page
    Then it lists the top songs in that order with their covers, each opening its song page and offering Request
    And when AirMeta cannot rank them, the page leaves the list out without an error

  @music/artist-essential-albums @usecase
  Scenario: Essential albums are the artist's most listened studio albums
    Given the artist's own studio albums, some counted by ListenBrainz
    When the artist page is shown
    Then Essential albums lists up to six of them, most listened first, and leaves out albums ListenBrainz has not counted
    And compilations, live albums and releases led by another artist are never essential

  @music/artist-members @web
  Scenario: An artist page links a band and its members
    Given a band whose members MusicBrainz lists, and a musician who plays in bands
    When a member opens the band's page
    Then it lists the members, each opening their own artist page, and how many people ListenBrainz says listen to the band
    When they open the musician's page
    Then it lists the bands they play in

  @music/artist-photo-deezer-first @usecase
  Scenario: The artist page uses AirMeta's composed portrait
    Given AirMeta has composed a portrait from Deezer or fanart.tv
    When the member opens the artist page
    Then the page uses that portrait if its source is available


  @music/official-artwork @api
  Scenario: An artist page shows official artwork
    Given AirMeta has found the artist's portrait and album covers
    When the member opens their artist page
    Then the page shows the portrait and covers from the composed responses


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
  Scenario: Automatic requests of a playlist request only the songs matched to MusicBrainz
    Given a synced playlist with songs that are matched and songs that are not
    When the member turns on automatic requests
    Then each matched song is requested as the member, under their approval and weekly quota
    And the others are counted as not matched and are not requested
    And a song that is matched later is requested the next time the playlist is checked

  @music/song-requested @usecase
  Scenario: A song is got by requesting its MusicBrainz recording
    Given a song on MusicBrainz, found by search, on an album page or in a synced playlist
    When a member chooses Request
    Then a request for the song's MusicBrainz recording is made, and the song is liked on their list
    And a connector's song is never downloaded directly, outside a request

  @music/sources-admin @web
  Scenario: The administrator signs in a music service as the instance's music source
    Given an administrator on the music sources next to the indexers
    When they add NetEase Cloud Music and sign in to its paid account
    Then the source is listed with its account, its health, its priority and whether it is on
    And a member who is not an administrator cannot see or change music sources

  @music/song-from-source @usecase
  Scenario: A song request is fetched from the music sources
    Given an approved request for a song
    When it is fulfilled
    Then the music sources that are on are searched in their order, and the first song with the same title, artist, length and version that a source serves in full is downloaded
    And the song is filed under its MusicBrainz album, and its download completes the request
    And a song the library holds completes the request at once, and one no source has waits and is searched again
    And a member's own NetEase link is never used to fetch audio

  @music/album-from-source @usecase
  Scenario: An album no indexer has is fetched song by song from the music sources
    Given an approved request for an album that no indexer lists
    When it is fulfilled
    Then each song of the album the library does not hold is fetched from the music sources, a few at a time
    And the request is completed once the library holds every song of the album

  @music/source-availability @usecase
  Scenario: Whether a song can be fetched is checked once for the whole instance
    Given a music source that is on
    When the songs of synced playlists are checked
    Then each song is checked with the source's account and every member sees the same result
    And a source that must be signed in again is skipped, and its row says so

  @music/playlist-song-download-source @web
  Scenario: Downloading a playlist song uses the music source of its service
    Given a member on a synced NetEase playlist
    When they download one of its songs
    Then the file comes through the NetEase music source
    And without one the member is told the administrator has not set up a music source

  @music/artist-follow @usecase
  Scenario: Following an artist tells of their new albums, or requests them
    Given a member follows an artist, to be told of new albums (the default) or to have them requested
    When the follow is checked, once a day
    Then a follow that tells counts each album and EP released from the day of the follow as new, and tells the member of them in one message
    And an automatic follow requests each of them as the member, through the same path as the member's own requests: it waits for approval unless the member's requests start at once
    And with every album asked for, their earlier albums are requested as well
    And an album the member asked for before, the library holds, someone already requested or that is never got is not requested
    And when the member's weekly quota is used up, the rest are requested at a later check
    And the follow's requests mark nothing on the member's list

  @music/artist-unfollow @api
  Scenario: Unfollowing an artist withdraws the follow's requests that are not downloading
    Given an automatic artist follow whose requests wait for approval, wait for a release, download or are done
    When the member unfollows the artist
    Then the requests that have not started downloading are withdrawn
    And those downloading or done stay
    And an artist or an author cannot be requested, only followed

  @music/search-artists-songs @web
  Scenario: Music search finds artists and songs, to follow and to get
    Given MusicBrainz knows an artist and their songs
    When a member searches Music
    Then the results list albums, artists and songs
    And an artist page offers Follow, and a song offers Request
    And each artist shows their photo and each song the cover of its album, where one is known

  @music/playlist-song-in-library @api
  Scenario: A song downloaded from a connector is filed in the library on its MusicBrainz album
    Given a connector song tied to a MusicBrainz recording and album
    When it downloads from Netease
    Then its file is filed under Music/Artist/Album (Year) of that album and placed on its MusicBrainz track
    And the album and the song are listed in Music → Library and play from the storage
    And a song downloaded before it was matched is listed on its MusicBrainz album and track once it is matched, where its file already is

  @music/playlist-unmatched-shown @web
  Scenario: A playlist shows which songs are not matched to MusicBrainz
    Given a synced playlist with a song MusicBrainz does not know
    When a member opens the playlist
    Then that song is marked as not on MusicBrainz and cannot be requested
    And a matched song offers Request, or shows where its request stands

  @music/discover-charts-and-grid @web
  Scenario: Discover shows Deezer's charts as rails, and becomes a grid once a genre is chosen
    Given a member on the Music Discover tab
    When it opens
    Then it shows new releases, top albums, top songs and top artists as rails with Deezer's covers and photos, each with a link to see all of it
    And Albums, Songs and Artists each show their own charts by genre
    And choosing a genre replaces the rails with one grid of that genre, kept in the address
    And clearing the filters brings the rails back

  @music/genre-tiles @web
  Scenario: Browse by genre shows each genre as a tile in its own colour
    Given a member on the Music Discover tab
    When they reach Browse by genre
    Then each genre is a tile in a colour of its own, with its name and a picture of it
    And clicking a tile opens the grid of that genre

  @music/charts-from-deezer @usecase
  Scenario: Music charts come from Deezer through AirMeta
    Given AirMeta serves Deezer's charts
    When a member opens a music chart
    Then the albums, songs or artists of that genre are read from Deezer through AirMeta, with Deezer's own covers and photos
    And the top artists are Deezer's artist chart

  @music/genre-artists-from-songs @usecase
  Scenario: Discover shows the Deezer artist chart for the selected genre
    Given AirMeta serves Deezer's artist charts
    When a member looks at the artists of a genre on Music Discover
    Then they see the artists in chart order with the photos Deezer supplies
    And each artist links to their MusicBrainz page when matched, or their Deezer page

  @music/charts-by-country @usecase
  Scenario: A country's music chart comes from Apple Music through AirMeta
    Given AirMeta lists Apple Music
    When a member picks a country on Music Discover
    Then the most played albums or songs in that country are read from Apple Music through AirMeta, with Apple's own artwork
    And Apple Music is listed on Admin › Metadata › Sources, always on while AirMeta serves it

  @music/charts-spotify-by-country @usecase
  Scenario: A country's song chart is Spotify's daily chart from kworb.net, with how songs move
    Given AirMeta serves the composed Spotify chart
    When a member picks a country Spotify charts and looks at songs
    Then Spotify's daily songs there are read from kworb.net through AirMeta, each with its move since the day before, or new or back on the chart
    And each song shows the cover of the album MusicBrainz files it under, else of the very song on the country's Apple Music chart or on Deezer
    And the AirMeta row on Admin › Metadata › Sources lists kworb.net among its upstreams
    And Discover names the chart it shows: Spotify, or Apple Music when Spotify's cannot be read
    And for a country Spotify does not chart, or while kworb.net cannot be read, the songs come from Apple Music
    And Discover's opening and Songs views start with a rail of the songs most played in the country of the browser's language, named with its source, whose All opens that country's chart

  @music/chart-links-by-id @web
  Scenario: A chart entry links straight to its page
    Given a chart lists songs, albums and artists AirMeta has matched to MusicBrainz
    When the chart is shown
    Then each entry links to its song, album or artist page by its MusicBrainz id, with nothing looked up when it is opened
    And an entry AirMeta has not matched links to its address by its source's id

  @music/pages-read-airmeta-at-once @usecase
  Scenario: Album and artist pages read MusicBrainz through AirMeta without waiting their turn
    Given MusicBrainz is read through AirMeta, which keeps MusicBrainz's pace for every instance
    When a member opens an album or an artist page
    Then its MusicBrainz reads go out at once, the artist and their albums together
    And when AirMeta says it is busy, the read is tried again when it asks, if that is soon
    And MusicBrainz read directly is still asked at most once a second
    And album search and album pages give covers by their Cover Art Archive address, from what MusicBrainz says the archive holds, without asking the archive first

  @music/empty-library-discover @web
  Scenario: An empty Music library opens Discover instead
    Given the drive holds no music
    When a member opens Music
    Then they are taken to the Discover tab

  @music/pages-by-musicbrainz-id @web
  Scenario: Albums, songs and artists each have one address, by their MusicBrainz id
    Given an album, a song and an artist MusicBrainz knows
    When a member opens each from Music, search, a playlist or the player
    Then the address is /music/albums/<id>, /music/songs/<id> or /music/artists/<id>, with the MusicBrainz id
    And an address in an older form opens the same page at its new address
    And a song page shows the song, its artists and the album it is filed under, and plays it from the library or offers Request

  @music/not-yet-in-musicbrainz @web
  Scenario: Music MusicBrainz does not know yet opens by its source's id
    Given a song, album or artist from Deezer, Apple Music or Spotify that AirMeta could not match to MusicBrainz
    When a member opens its address, such as /music/songs/spotify-<id>
    Then the page shows its title and artist, says MusicBrainz does not know it yet, and links to it at its source
    And once AirMeta has matched it, the same address opens the MusicBrainz page at its own address

  @music/artwork-kept @usecase
  Scenario: The music library reads covers from its albums
    Given the background refresher has found a held album's cover
    When a member opens their music library
    Then the cover shows without asking the metadata service


  @music/followed-artist-quiet @usecase
  Scenario: Checking a followed artist uses the covers already in the album list
    Given an artist with albums available to request
    When the instance checks the artist for new albums
    Then it uses the covers supplied with the albums


  @music/charts-from-snapshot @api
  Scenario: A chart opens with entries and artwork from AirMeta
    Given AirMeta serves the chart through /v1/charts
    When a member opens a page of the chart
    Then Airkino reads the entries and artwork in one request to AirMeta
    And Airkino keeps no local copy of the chart

  @music/rails-on-view @web
  Scenario: Discover loads each chart when it comes into view
    When a member opens Discover
    Then charts below the fold are fetched only when scrolled into view
