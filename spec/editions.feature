Feature: Editions and hosted-download usage
  Community is free with scale limits; Pro, a license bought in the cloud and synced from it, lifts them.
  Hosted download is metered per instance to show what it used; the cloud counts it per account.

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

  @editions/pro-from-sync @api
  Scenario: Pro bought in the cloud unlocks at the next sync
    Given a Community instance connected to the cloud
    When Pro is bought for the instance in the cloud and the instance syncs
    Then the instance is Pro without a redeploy, and the limits no longer apply

  @editions/license-page @web
  Scenario: Admin › Site shows edition status, usage against limits on Community, and unlimited usage on Pro
    Given a Community instance
    When an administrator opens Admin › Site
    Then each limit shows its usage, the full ones highlighted, next to what Pro unlocks
    And Pro is bought in the cloud, with no licence code to enter
    And on Pro the page shows the site's Pro badge, cloud account, and usage without limits

  @editions/members-count @web
  Scenario: The member count shows Community's limit
    Given a Community instance with three members
    When an administrator opens Users
    Then the count reads "3 / 5", and on Pro it reads only the number

  @editions/hosted-usage-card @web
  Scenario: The hosted-download card shows this month's usage against the account's allowance
    Given an instance whose account may use hosted download with a monthly allowance and a limit on concurrent tasks
    When an administrator opens Admin › Downloads
    Then the hosted-download card shows the traffic used this month, the allowance left and the concurrent tasks allowed

  @editions/hosted-metering @usecase
  Scenario: Hosted traffic is metered per instance
    Given a download running on the hosted downloader
    When its node reports progress
    Then the bytes it downloaded and uploaded since its last report are added to this month's usage
    And the license sync no longer reports usage to the cloud
