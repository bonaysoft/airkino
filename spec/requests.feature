Feature: Requests
  Regular users ask for media; administrators approve, fulfil or reject.

  @requests/create @web
  Scenario: A user requests something they want
    Given an authenticated regular user
    When they request a film from its detail page or from New request
    Then the request appears in their list as pending
    And requesting the same item again while it is open is refused with a message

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
