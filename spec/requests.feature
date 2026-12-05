Feature: Requests
  Regular users ask for media; administrators approve, fulfil or reject.

  @requests/create @web
  Scenario: A user requests something they want
    Given an authenticated regular user
    When they choose Request on a film's page or use New request
    Then the request appears in their list as pending
    And requesting the same item again while it is open is refused with a message

  @requests/one-per-work @api
  Scenario: A work has one open request, whoever made it
    Given a member has requested a film, a season, an album, a song or a book in one format
    When another member opens that work
    Then they see where the request stands, Waiting for approval, Waiting for release or downloading, and cannot request it
    And a request they send for it anyway is refused as already open
    And only the requester or an administrator can withdraw it, and My requests lists it only for the requester
    And once it is rejected or withdrawn, the work can be requested again

  @requests/marks-list @api
  Scenario: Requesting a work marks it on the requester's own list
    Given a member who has not marked a work
    When they request a film, a season of a series or a book
    Then the film, the series or the book is marked wanted on their list
    And when they request an album or a song, it is liked
    And a work they had already marked, as wanted, watched or liked, keeps its mark
    And nothing is marked on another member's list

  @requests/one-per-work-migration @usecase
  Scenario: Duplicate open requests from before become one
    Given several members had an open request for the same work
    When the instance is upgraded
    Then the earliest request stays open and the others are withdrawn
    And each withdrawn requester has the work marked on their own list

  @requests/follows-become-subscriptions @usecase
  Scenario: Follows from before become subscriptions
    Given members followed artists and authors by requesting them, followed seasons of series, and followed web novels
    When the instance is upgraded
    Then each artist or author follow becomes an automatic follow with its scope, formats and known works, and its follow request is withdrawn
    And each followed season becomes an automatic follow of its series, knowing the seasons up to it
    And each followed novel becomes a follow that tells, keeping its new chapters and whether it ended
    And the album and book requests the old follows made are adopted by the follow at its first check

  @requests/visibility @web
  Scenario: Users see their own requests and administrators see all
    Given requests from several users
    When a regular user opens Requests
    Then they see only their own requests, without approval actions or the all users / mine switch
    And an administrator sees every user's requests

  @requests/approve-reject @web
  Scenario: An administrator approves or rejects a pending request
    Given a pending request from a regular user
    When an administrator approves it
    Then it becomes approved and the pending badge in the sidebar goes down
    And when an administrator rejects another request with a reason, the requester sees that reason

  @requests/fulfil @api
  Scenario: A request completes when its download completes
    Given an approved request
    When an administrator starts a download from that request and the download completes
    Then the request becomes completed

  @requests/auto-fulfil @usecase
  Scenario: An auto-approved request starts downloading the release the rules choose
    Given a member whose requests are approved automatically, and indexers that find releases for a film
    When the member requests the film
    Then the request is approved without an administrator
    And the download of the release the fulfilment rules choose starts for the member, with nobody stepping in

  @requests/approval-fulfils @api
  Scenario: Approving a request hands it to automatic fulfilment
    Given a pending request from a member
    When an administrator approves it
    Then automatic fulfilment is asked to find its release

  @requests/wait-and-retry @usecase
  Scenario: A request with no acceptable release waits and is searched again
    Given an approved request for which no release passes the rules
    When it is searched
    Then it waits for a release and is searched again after the rules' interval
    And once a release passes the rules at a later search, its download starts

  @requests/manual-pick @web
  Scenario: An administrator picks a release for a request automatic fulfilment could not satisfy
    Given an approved request that is waiting for a release
    When an administrator opens Request approvals, Could not fetch, and searches by hand
    Then the releases are listed with the ones the rules accept marked
    And choosing one starts its download for the request

  @requests/manual-pick-api @api
  Scenario: A picked release starts the request's download
    Given an approved request without a download
    When an administrator fulfils it with a release they picked
    Then the request is linked to a new download of that release, which the requester owns

  @requests/my-requests @web
  Scenario: My requests groups requests by where they stand
    Given a member with requests on the way, recently added and not approved
    When they open My requests in the poster view and the list view
    Then each tab lists its requests with one status line
    And a downloading request shows its progress, Play now and Cancel
    And a request waiting for a release says so

  @requests/cancel @api
  Scenario: Cancelling a downloading request stops its download and withdraws it
    Given a request whose download is running
    When the requester cancels it
    Then the download is cancelled and the request is withdrawn

  @requests/activity @web
  Scenario: The activity panel shows what is in flight and links to My requests
    Given a member with a request downloading and one waiting for a release
    When they open the activity indicator in the top bar
    Then the panel lists the download with its progress, Play now and Cancel, and the waiting request with Retry now
    And it links to My requests

  @requests/season-airs @usecase
  Scenario: A season request fetches episodes as they air and completes when the season ends
    Given a season request with aired episodes that are not in the library
    When it is searched
    Then a download starts for each missing aired episode the rules accept
    And the next air date is kept for My requests
    And the request stays open while the season airs, and completes once the season has ended and the library holds every episode

  @requests/upgrade @usecase
  Scenario: A title in the library is upgraded up to the rules' ceiling
    Given upgrades are on, and a completed request fulfilled below the ceiling
    When a release of a higher tier, not above the ceiling, appears
    Then its download starts for the request, and a title already at the ceiling is never searched again

  @requests/never-get @usecase
  Scenario: A title on the never-get list is not requested
    Given a title the administrator never wants fetched
    When a member requests it
    Then the request is refused

  @requests/get-series @web
  Scenario: Requesting a series asks which seasons, and follows an airing one
    Given a member on a series page
    When they choose Request
    Then a dialog lists the aired seasons, all chosen except those already in the library or asked for
    And its button names how many seasons and episodes it gets
    And an airing series offers Follow, on by default, which follows the series to be told of its new seasons; an ended series, or one the member follows already, does not
    And the dialog says whether the request starts at once or waits for an administrator's approval
    And once confirmed, one request per season is made, and the series page and My requests show it at once

  @requests/own-policy @api
  Scenario: A member reads whether their requests are approved automatically
    Given a member without automatic approval and an administrator
    When each reads their own approval policy
    Then the member's requests need approval and the administrator's do not
    And once an administrator turns on automatic approval for the member, the member's policy says so

