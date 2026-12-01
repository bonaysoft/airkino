Feature: Download nodes
  A download node has its own key and joins an Airkino instance with a one-time join code.

  @nodes/join-with-code @api @e2e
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
