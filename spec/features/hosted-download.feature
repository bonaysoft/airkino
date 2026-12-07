Feature: Hosted download
  Hosted download is a cloud service. An instance connected to a cloud account
  gets an official download node automatically while the account may use the service: the
  free allowance every account holds, a Pro license's, or a plan bought on its own (ADR 0011).

  @hosted/connect-account @web
  Scenario: An administrator connects the instance to a cloud account
    Given an instance registered with the cloud that belongs to no account
    When an administrator chooses Connect account on Admin › License
    Then the page shows a code and a link to approve it in the cloud
    When the administrator approves the code in the cloud
    Then the page shows the account the instance belongs to
    When the instance is released in the cloud and syncs
    Then the page shows that it is not connected

  @hosted/claim @api
  Scenario: The instance starts a claim with its own key
    Given an instance registered with the cloud
    When an administrator starts a claim
    Then the instance registers when needed and returns the cloud's code, approval link and expiry
    And starting a claim for an instance that already belongs to an account is refused as already connected

  @hosted/provision-from-services @api
  Scenario: A connected instance gets the hosted downloader on the free allowance
    Given an instance whose account may use hosted download, holding no license
    When the instance syncs
    Then it has registered anonymously with its own key
    And it has an enabled hosted downloader that administrators can see but not change or delete
    And it has asked the cloud's hosted-download service to attach a node to that downloader with a join code

  @hosted/service-removed @api
  Scenario: Losing the service disables the hosted downloader
    Given an instance with the hosted downloader and a download running on it
    When the instance leaves its account, or the account may no longer use hosted download, and the instance syncs
    Then the downloader is disabled, its node can no longer connect, and the running download fails with entitlement_ended so it can be retried on another downloader

  @hosted/refused @api
  Scenario: A refused attachment is shown, not failed
    Given an instance whose account may use hosted download
    When the cloud refuses the attachment because the account's allowance is used up, or the instance needs an account
    Then the sync succeeds and the license shows the reason
    And the next sync that attaches clears it

  @hosted/attachment-failed @web
  Scenario: The hosted card says in words why no node is assigned
    Given an enabled hosted downloader whose node is not connected
    When the cloud reports that its attachment failed, for example because no node is free
    Then the card says why in the reader's language and that Refresh tries again, never the cloud's error code
    And once a node connects the reason is no longer shown

  @hosted/built-in-cloud @unit
  Scenario: Every instance uses the built-in cloud
    Given an instance with no configuration
    When the scheduled sync runs
    Then the instance registers with the cloud at its built-in origin
    And while the cloud cannot be reached the sync fails, there is no hosted downloader, and the next sync tries again
    And the edition links to the cloud's pages to manage the account and to buy Pro or hosted download

  @hosted/queued-in-cloud @api
  Scenario: A hosted download waits in the cloud's queue instead of being refused
    Given an instance with the hosted downloader whose account is at its concurrent task limit
    When a user starts another download on the hosted downloader
    Then the download is accepted and shown as queued with the reason, and nothing downloads yet
    When the cloud starts it
    Then a hosted node claims it and it runs

  @hosted/claim-checks @api
  Scenario: Only a waiting hosted download can be claimed, and only by a hosted node
    Given a hosted download waiting in the cloud's queue
    When a node that is not joined to the hosted downloader claims it, or the download was withdrawn or moved
    Then the claim is refused and the download does not start on that node

  @hosted/several-nodes @unit
  Scenario: An instance uses several hosted nodes
    Given the cloud wants two hosted nodes for the instance and one has joined
    When the instance syncs
    Then it issues another join code so a second node can join the same hosted downloader
    And each download stays on the node that claimed it, and its stream reads go to that node

  @hosted/node-lost @api
  Scenario: A hosted download whose node goes away is queued again
    Given a hosted download running on a node
    When that node's session closes
    Then the instance submits the download to the cloud again

  @hosted/release-requeues @api
  Scenario: A started download the node could not claim waits again
    Given a hosted download the cloud started on a node that cannot reach the instance yet
    When the node releases it
    Then it waits in the queue again and starts once a node can claim it
