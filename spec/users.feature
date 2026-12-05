Feature: Users and approval policy
  Administrators see the library's members and decide, per member, whether requests are
  approved without them and how many of each kind may be requested in a week (G8, G13).

  @users/list @api
  Scenario: An administrator sees each member's policy and this month
    Given an administrator and a member who requested a film this month
    When the administrator lists the members and opens the member
    Then each member shows their role, whether their requests are approved automatically and their requests this month
    And the member's details show what they watched this month, their recent requests and their devices
    And a member who is not an administrator cannot list or change members

  @users/page @web
  Scenario: Admin › Users shows members on the left and the chosen member's details on the right
    Given members who request with and without approval, one of them watching an episode
    When an administrator opens Admin › Users and picks a member
    Then each row shows how the member requests, what they are watching and their requests this month
    And the details show this month's numbers, recent requests, weekly quotas and devices

  @users/auto-approve @api
  Scenario: Turning off a member's auto-approval sends their requests to approval
    Given a member the administrator just added, whose requests are approved automatically
    When an administrator turns auto-approval off and the member requests a film
    Then the request waits for an administrator's approval

  @users/policy-page @web
  Scenario: An administrator changes a member's auto-approval and weekly quotas
    Given a member on Admin › Users
    When the administrator turns auto-approval off and sets weekly quotas per kind
    Then the member's row says their requests need approval and the quotas are saved
    And a quota that is not a whole number from 0 to 100 is refused before saving

  @users/weekly-quota @api
  Scenario: A request beyond the member's weekly quota is refused with the reason
    Given a member allowed two film requests a week
    When they request a third film within seven days
    Then the request is refused, saying the quota is used up and when another request fits
    And the member's own policy says the quota is used up and when another request fits
    And requests of other kinds, an administrator's requests and requests after the quota is cleared go through

  @users/quota-at-control @web
  Scenario: A member sees a used-up weekly quota where they asked
    Given a member whose weekly quota for a kind is used up
    When they choose Request on a film, request seasons of a series, follow a series or request again
    Then the reason and when another request fits appear beside that control, in their language, once
    And Request for a series says the quota is used up instead of promising an instant start, and stays open

  @users/role @api
  Scenario: An administrator makes a member an administrator, or back to a member
    Given an administrator and a member
    When the administrator makes the member an administrator and then a member again
    Then the member can manage members only while they are an administrator
    And an administrator cannot change their own role or remove themselves

  @users/role-and-remove-page @web
  Scenario: Role and removal from the member's details
    Given members on Admin › Users
    When the administrator makes one an administrator and removes another after confirming
    Then the new administrator can be removed only after becoming a member again
    And the removed member leaves the list

  @users/remove @api
  Scenario: A removed member cannot sign in, and their data is kept for 30 days
    Given a member with a request, a Jellyfin app password and a Stremio add-on
    When an administrator removes them
    Then they cannot sign in, their browser session ends, and their Jellyfin and Stremio access stops
    And they leave the members list
    And their data is kept for 30 days, then deleted
