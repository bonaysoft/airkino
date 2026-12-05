Feature: Notifications
  Administrators send notifications to channels (Telegram, Bark, WeCom, email, ntfy, Discord,
  signed webhooks) and choose which events go where; members bind their own channel to hear
  about their requests.

  @notifications/channel-test @api
  Scenario: A configured channel receives a test notification
    Given an administrator who added a Telegram channel with a bot token and chat ID
    When they choose "Send a test" on it
    Then the bot sends a test message to that chat
    And the channel shows it is working, or the reason the channel refused it

  @notifications/channel-kinds @usecase
  Scenario: Each kind of channel is sent in its own service's format
    Given a channel of each kind: Telegram, Bark, WeCom, email, ntfy, Discord and webhook
    When a notification goes to it
    Then each service receives the title and text in the request it expects
    And a service that refuses the message is reported with its reason

  @notifications/admin-only @api
  Scenario: Only administrators manage the channels and the matrix
    Given a member who is not an administrator
    When they read or change Admin › Notifications
    Then they are refused
    And they can still bind their own channel under Settings › Notifications

  @notifications/requester-ready @usecase
  Scenario: The requester hears on their own channel when their request is in the library
    Given a member who bound their own channel and wants to hear when requests are ready
    And the matrix sends "Request ready" to the requester
    When the download that fulfils their request completes
    Then their own channel receives "Request ready" for that title

  @notifications/requester-declined @api
  Scenario: The requester hears why their request was declined
    Given a member with their own channel and a pending request
    When an administrator declines it with a reason
    Then a "Request declined" notification with the reason is sent to the member's channel

  @notifications/matrix-unchecked @usecase @api
  Scenario: An event unchecked in the matrix is no longer sent
    Given a channel that gets "New request"
    When an administrator unchecks "New request" for that channel
    Then a new request is no longer sent to it
    And the matrix keeps the choice

  @notifications/webhook-signed @usecase
  Scenario: Webhook deliveries are signed so the receiver can verify them
    Given a webhook channel, which Airkino gives a signing secret
    When a notification is delivered to it
    Then the request carries X-Airkino-Timestamp and X-Airkino-Signature
    And the signature is the HMAC-SHA256 of "timestamp.body" with the secret, which the receiver can recompute

  @notifications/credentials-encrypted @usecase @api
  Scenario: Channel credentials are stored encrypted and shown masked
    Given an administrator who added a channel with a credential (a bot token, a key, a webhook URL or signing secret)
    When the channel is saved and read back
    Then the credential is stored encrypted with the instance's credentials secret and decrypted only to send
    And it is shown masked as "••••" with its last four characters, and saving it left empty keeps it
    And a webhook's signing secret can be shown on request to set up the receiver

  @notifications/new-works @usecase
  Scenario: A follow that tells sends one message for the new works a check finds
    Given a member following an artist, an author or a series to be told of new works
    When a check finds new works
    Then the member gets one "new works" message naming them, on the channels that take it
    And member channels saved before the event existed take it

  @notifications/new-episodes-hourly @usecase
  Scenario: New episodes of one series within an hour arrive as one message
    Given a member following a season
    When three of its episodes arrive within an hour
    Then their channel gets one "New episodes" message an hour after the first, naming all three

  @notifications/health-three-failures @usecase
  Scenario: A health problem is told after three failed checks in a row, once
    Given a node, a storage or an indexer that keeps failing its checks
    When it fails the third check in a row
    Then the administrators are told once
    And they are told again only after it recovered and failed three times more

  @notifications/admin-page @web
  Scenario: Admin › Notifications shows the channels and the event × channel matrix
    Given an administrator with a Telegram channel and a webhook
    When they open Admin › Notifications
    Then each channel shows its status and "Send a test"
    And the matrix lists every event against each channel and the requester, and toggling a cell saves it

  @notifications/member-settings @web
  Scenario: A member binds their own channel and chooses what it tells them
    Given a member without a channel
    When they bind one under Settings › Notifications and choose the events
    Then the channel and the chosen events show there, with "Send a test" and "Unbind"
