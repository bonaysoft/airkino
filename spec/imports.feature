Feature: Imports
  Members bring what they want to watch from other services into Airkino (Settings › Imports).
  Each source either only saves new titles or also requests them.

  @imports/douban-match-once @usecase
  Scenario: A Douban sync looks up only entries it has not matched before
    Given a Douban library whose entries were matched in an earlier sync
    When it syncs again with no new entries
    Then no title is looked up again
    And the library stays as it was

  @imports/douban-new-entries @usecase
  Scenario: New Douban entries are matched on the next sync
    Given a Douban library synced before
    When new entries appear
    Then only the new entries are looked up

  @imports/trakt-sync @api
  Scenario: Connecting Trakt brings its watchlist, lists and history into the library
    Given an instance with a Trakt app
    When a member connects Trakt by entering the code it shows on trakt.tv
    Then their Trakt tokens are stored encrypted and never returned by the API
    And the sync saves their watchlist and list titles, and marks what they watched as watched
    And under "request new titles" the new wanted titles are requested

  @imports/list-link-sync @api
  Scenario: A followed list link syncs on its schedule and requests new titles
    Given a member who pastes a public Letterboxd, TMDB or MDBList list link
    When the list syncs, at once and then daily or weekly
    Then its titles are saved to their library, with its name, size and how many the library holds
    And when its policy is to request, titles new to the list are requested once
    And an IMDb list link is not read; the member is told to import it through MDBList

  @imports/never-get @usecase
  Scenario: An import never requests a title on the never-get list
    Given a title an administrator put on Never get, or the member put on their own Never get
    When an import with the request policy brings that title in
    Then the title is saved but not requested, now or on any later sync

  @imports/never-get-from-title @web
  Scenario: A member puts a film or series on their own Never get from its page
    Given a signed-in member on a film or series page, whether or not the library holds it
    When they choose "Never get" in its More menu
    Then the title is on their own Never get, and the menu offers "Remove from Never get" to undo it
    And for an administrator the item is "Never get (everyone)", which puts the title on the instance list every member's imports respect, and they can see and undo it there

  @imports/settings @web
  Scenario: Settings › Imports lists the sources with their policy
    Given a signed-in member on Settings › Imports
    Then Douban, NetEase Cloud Music, Trakt and list links are listed with whether they are connected and when they last synced
    And they can choose whether Douban's and Trakt's new titles are only saved or also requested
    And they can connect Trakt with a code, add a list link with its frequency and policy, and sync or remove each source

  @imports/music-profile-link @web
  Scenario: A member links their NetEase Cloud Music profile without signing in
    Given a signed-in member on Settings › Imports
    When they paste their NetEase profile link or user id, or search their nickname and pick themselves
    Then NetEase is connected with their name and picture, with no sign-in
    And their public playlists are listed to choose which to sync, with a hint that a private playlist must be made public to sync

  @imports/music-profile-migrated @usecase
  Scenario: A member who signed in to NetEase before keeps their playlists
    Given a member who signed in to NetEase before profiles could be linked
    When the instance is upgraded
    Then their NetEase is linked to the same profile, their sign-in is forgotten, and the playlists they chose keep syncing
