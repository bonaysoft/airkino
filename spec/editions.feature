Feature: Editions and hosted-download usage
  Community is free with scale limits; Pro, a one-time license synced from Charter, lifts them.
  Hosted download is metered per instance and reported to Charter.

  @editions/community-limit @usecase
  Scenario: Community refuses one more item past a limit, and what exists keeps working
    Given a Community instance that has one storage, one own download node, five members, one indexer besides Knaben and one notification channel
    When an administrator adds another of any of them
    Then the action is refused as needing Pro
    And the existing storage, node, members, indexer and channel keep working and can still be changed

  @editions/pro-required-dialog @web
  Scenario: An action past a limit explains that it needs Pro
    Given a Community instance at its storage limit
    When an administrator chooses Add storage
    Then a dialog says the storage limit is reached and that Pro allows more, with a link to the license page
    And the page itself carries no Pro marks

  @editions/pro-features @usecase
  Scenario: Pro-only features are refused on Community
    Given a Community instance
    When an administrator sets a weekly quota, turns on automatic upgrades or turns on machine-translated subtitles
    Then each is refused as needing Pro
    And upgrades and machine translations turned on before the license ended do not run

  @editions/activate-code @api
  Scenario: Entering a license code unlocks Pro at once
    Given a Community instance connected to Charter and a license code for Pro
    When an administrator enters the code on the license page
    Then the instance is Pro without a redeploy, and the limits no longer apply

  @editions/invalid-code @api
  Scenario: An unknown or used license code is refused
    Given a Community instance connected to Charter
    When an administrator enters a code Charter does not know, or one bound to another instance
    Then the code is refused with the reason, and the instance stays on Community

  @editions/license-page @web
  Scenario: The license page shows usage against each limit and what Pro unlocks
    Given a Community instance
    When an administrator opens Admin › License
    Then each limit shows its usage, the full ones highlighted, next to what Pro unlocks and the features both editions share
    And on Pro the page shows the license details and the usage without limits

  @editions/members-count @web
  Scenario: The member count shows Community's limit
    Given a Community instance with three members
    When an administrator opens Users
    Then the count reads "3 / 5", and on Pro it reads only the number

  @editions/hosted-usage-card @web
  Scenario: The hosted-download card shows this month's usage
    Given an instance whose license grants hosted download with a monthly allowance and a traffic pack
    When an administrator opens Admin › Downloads
    Then the hosted-download card shows the traffic used this month, the allowance left and the pack balance

  @editions/hosted-metering @usecase
  Scenario: Hosted traffic is metered per instance and reported to Charter
    Given a download running on the hosted downloader
    When its node reports progress
    Then the bytes it downloaded and uploaded since its last report are added to this month's usage
    And the next license sync reports this month's usage to Charter
