Feature: Imports
  Members bring what they want to watch from other services into Airtrove (Settings › Imports).
  Each source either only saves new titles or also requests them.

  @imports/douban-match-once @unit
  Scenario: A Douban sync looks up only entries it has not matched before
    Given a Douban library whose entries were matched in an earlier sync
    When it syncs again with no new entries
    Then no title is looked up again
    And the library stays as it was

  @imports/douban-new-entries @unit
  Scenario: New Douban entries are matched on the next sync
    Given a Douban library synced before
    When new entries appear
    Then only the new entries are looked up

  @imports/pending-matches @unit
  Scenario: Films still being matched are counted and looked up again soon
    Given a followed list some of whose films are still being matched
    When it syncs
    Then the films already matched are saved, and the result says how many are still being matched
    And the list is checked again within the hour, asking only about those films

  @imports/match-source-away @unit
  Scenario: A sync that cannot reach the matcher fails and keeps what it had
    Given a followed list synced before, with films still to be matched
    When it syncs while the metadata service cannot be reached
    Then the sync fails with the reason, and the list keeps the films and the count it had

  @imports/match-answered-in-part @unit
  Scenario: A sync that the matcher answers only in part keeps the films it matched
    Given a followed list with more films than the metadata service matches in one reply
    When it syncs and the metadata service answers only some of them
    Then the films it matched are saved, and the rest are counted as still being matched
    And the list is checked again within the hour, asking only about those films

  @imports/long-list-in-parts @unit
  Scenario: A long list is brought in a part at a time
    Given a followed list or a connected account with more new titles than one part holds
    When it syncs
    Then the titles of the first part are saved, and the source says how many are still to come
    And the sync carries on with the next part right after, until every title is in

  @imports/trakt-sync @unit
  Scenario: Connecting Trakt brings its watchlist, lists and history into the library
    Given an instance with a Trakt app
    When a member connects Trakt by entering the code it shows on trakt.tv
    Then their Trakt tokens are stored encrypted and never returned by the API
    And the sync saves their watchlist and list titles, and marks what they watched as watched
    And under "request new titles" the new wanted titles are requested

  @imports/list-link-sync @unit
  Scenario: A followed list link syncs on its schedule and requests new titles
    Given a member who pastes a public Letterboxd, TMDB or MDBList list link
    When the list syncs, at once and then daily or weekly
    Then its titles are saved to their library, with its name, size and how many the library holds
    And when its policy is to request, titles new to the list are requested once
    And an IMDb list link is not read; the member is told to import it through MDBList

  @imports/first-import-requests-recent @unit
  Scenario: A first import requests a short wanted list whole and a long one by its recent marks
    Given a source whose policy is to request, synced for the first time
    When it lists at most ten wanted titles the library does not hold
    Then every one of them is requested
    And when it lists more, only the ten marked most recently within the last thirty days are requested
    And the rest are saved but never requested by a later sync
    And a later sync requests only titles marked within the last thirty days, or ones its source gives no date for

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

  @imports/list-first-result @web
  Scenario: A newly added list shows the result of its first sync
    Given a member adds a list in Settings
    When its background sync finishes
    Then the list row shows the result automatically

  @imports/list-manual-result @web
  Scenario: A list shows the latest result after Sync now
    Given a list with an earlier sync result in Settings
    When a member chooses Sync now and the sync finishes
    Then the row shows the latest result automatically

  @imports/list-sync-refresh @e2e
  Scenario: A member sees both sync results without reloading Settings
    Given a member who adds an outside list in Settings
    When the first sync finishes and they run Sync now to read the updated list
    Then they see the original list name followed by its new name on the same page
