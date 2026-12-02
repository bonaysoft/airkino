Feature: Hosted download
  An instance licensed for hosted download through Charter gets an official download node automatically.

  @hosted/provision-from-license @api
  Scenario: An entitled instance gets the hosted downloader automatically
    Given Charter grants the instance the hosted_download entitlement
    When the instance syncs its license
    Then it has registered anonymously with its own key
    And it has an enabled hosted downloader that administrators can see but not change or delete
    And it has asked Charter's hosted-download service, with its license, to attach a node to that downloader with a join code

  @hosted/entitlement-removed @api
  Scenario: Losing the entitlement disables the hosted downloader
    Given an instance with the hosted downloader and a download running on it
    When Charter stops granting hosted_download and the instance syncs
    Then the downloader is disabled, its node can no longer connect, and the running download fails with entitlement_ended so it can be retried on another downloader

  @hosted/no-charter @api
  Scenario: Without Charter there is no hosted download
    Given an instance with no Charter configured
    When the scheduled sync runs
    Then the instance registers nowhere and has no hosted downloader
