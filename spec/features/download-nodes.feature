Feature: Download nodes
  A download node has its own key and joins an Airkino instance with a one-time join code.

  @nodes/join-with-code @e2e
  Scenario: A self-hosted node joins with a join code and downloads
    Given an administrator adds a downloader and receives a join token
    When a node started with that join token joins the instance
    Then the downloader shows the node as connected
    And a torrent download and an HTTP download on it finish with their files uploaded to the configured storage

  @nodes/join-code-single-use @api
  Scenario: A join code works once and expires
    Given a join code that was already used, was issued more than 24 hours ago, or was replaced by a newer code
    When a node joins with it
    Then the join is refused and no key is bound to the downloader

  @nodes/session-requires-node-key @api
  Scenario: Only the joined node's key opens the downloader's session
    Given a downloader a node has joined
    When a session is opened with a proof from another key, with a replayed proof, or for a disabled downloader
    Then it is refused, while a fresh proof from the joined key opens it
    And joining again with a new code replaces the key and closes the old key's session

  @nodes/legacy-agent-migration @unit
  Scenario: An agent set up with an agent token moves to its own key on upgrade
    Given a downloader whose agent connects with an agent token issued before the upgrade
    When the instance is upgraded
    Then the old agent still connects and the administrator sees the downloader needs an agent update
    When the agent is updated, it exchanges its token for its own key once
    Then it connects with its key, the old token no longer opens a session, and the downloader no longer needs an update

  @nodes/no-agent-tokens @api
  Scenario: Administrators connect nodes only with join codes
    Given a signed-in administrator
    When they try to issue an agent token for a downloader
    Then no such operation exists and a join code is offered instead

  @nodes/many-instances @unit
  Scenario: One node serves two instances at once
    Given one node process joined to two Airkino instances
    When each instance assigns it a download
    Then both downloads run at the same time and each finishes on its own instance and storage

  @nodes/cloud-join-request @unit
  Scenario: A node connected to the hosted-download service joins an instance on request
    Given a node configured with a cloud URL and node token
    When the service sends it a join request carrying an instance's join code
    Then the node joins that instance, reports the result to the service, and serves that instance's downloads

  @nodes/cloud-usage-and-abort @unit
  Scenario: The hosted-download service meters a node's tasks and can abort one
    Given a node attached to an instance through the service, running a download
    Then it reports the task's downloaded and uploaded bytes to the service while it runs and once more when it ends
    When the account runs out of monthly bytes or loses the service, and the service aborts the task with reason quota_exceeded
    Then the node stops the task and the instance shows the download canceled with reason quota_exceeded

  @nodes/cloud-start-claim @unit
  Scenario: A hosted node runs only the tasks the hosted-download service starts
    Given a node connected to the hosted-download service and joined to an instance's hosted downloader
    When the instance assigns it a download directly
    Then the node refuses it and downloads nothing
    When the service tells the node to start that download
    Then the node claims it from the instance and downloads it
    And when the instance refuses a claim, the node tells the service that the task did not run

  @nodes/pause-keeps-data @unit
  Scenario: A paused task keeps its data and resumes where it stopped
    Given a node downloading a torrent for an instance
    When the instance pauses the download
    Then the transfer stops, the downloaded data stays on the node, and a hosted node tells the service the task is paused
    When the download is resumed
    Then it continues without downloading again what it already has

  @nodes/no-cloud-without-config @unit
  Scenario: A node without cloud configuration never contacts a cloud
    Given a node with no cloud URL
    When it runs and serves downloads
    Then it opens no cloud connection and reports no usage
