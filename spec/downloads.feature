Feature: Download monitoring
  A user can monitor active download tasks without leaving the Downloads page.

  @downloads/live-task-monitoring @web
  Scenario: Live snapshots update a running download card
    Given the Downloads page shows a running task
    When successive snapshots report different downloaded bytes and download speed
    Then the card updates its speed and progress without navigation or a manual refresh

  @downloads/monitor-context @web
  Scenario: Live snapshots preserve the current monitoring context
    Given the Downloads page has loaded multiple pages from multiple downloaders
    When a snapshot updates a task in the all or matching status-filtered view
    Then the loaded pages, active filter, and tasks from other downloaders remain visible

  @downloads/live-task-monitoring @web
  Scenario: Live snapshots reconcile the task collection
    Given the Downloads page is connected to the live task stream
    When a snapshot adds, removes, or changes the status of a task
    Then the active task list is reconciled without a manual refresh

  @downloads/live-task-monitoring @web
  Scenario: Changing the status filter preserves the live connection
    Given the Downloads page is connected to the live task stream
    When the user changes the status filter
    Then the page continues with the existing browser event stream

  @downloads/live-task-monitoring @api
  Scenario: One unhealthy downloader does not stop live updates
    Given multiple downloaders provide live task events
    When one upstream event stream disconnects
    Then its connection is retried independently while other downloaders continue updating

  @downloads/airkino-agent-session-health @api
  Scenario: An airkino_agent connects over WebSocket Hibernation and reflects live health
    Given a user creates an airkino_agent downloader and issues a one-time agent token
    When the agent opens a WebSocket session using the token and sends a ping and hello frame
    Then the hub auto-responds with pong and the downloader health check reports online while connected

  @downloads/airkino-agent-multipart-upload @api
  Scenario: An airkino_agent completes a download by uploading parts directly to S3 storage
    Given a connected airkino_agent downloader and an enabled S3 storage
    When the user starts a download targeting that downloader and storage
    Then the agent receives a task assignment with a task-scoped upload token
    And after creating an upload session, uploading parts directly to S3, renewing part grants, and completing the upload, the download finishes with the assembled object stored

  @downloads/submit-with-shared-downloader @api
  Scenario: A regular user downloads without configuring anything
    Given an administrator has configured an enabled downloader and a default storage
    And a regular user who has configured nothing
    When the regular user submits a download
    Then the download is accepted and runs on the shared downloader
