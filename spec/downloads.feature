Feature: Download monitoring
  A user can monitor active download tasks without leaving the Downloads page.

  @downloads/live-task-monitoring @e2e
  Scenario: Pushed progress updates a running download card
    Given the Downloads page shows a running task and its live connection is open
    When the server pushes the task's new downloaded bytes and download speed
    Then the card shows them without a request to the API, a navigation or a manual refresh

  @downloads/live-task-monitoring @e2e
  Scenario: A pushed change reconciles the task collection
    Given the Downloads page is connected to the live connection
    When the server pushes that a task changed, such as reaching a terminal state
    Then the page reads the task list again once and shows the new state

  @downloads/live-task-monitoring @e2e
  Scenario: Nothing polls while the live connection is open
    Given the Downloads page shows a running task and its live connection is open
    When no change is pushed
    Then the page sends no further requests for the task list

  @downloads/live-fallback @web
  Scenario: Pages poll again while the live connection is down
    Given a page that follows a running download
    When its live connection is down
    Then it polls as it did before the live connection existed, and stops when the connection is back

  @downloads/live-connection @api
  Scenario: A signed-in browser opens one live connection, and an anonymous one is refused
    Given a signed-in member
    When their browser asks for the live connection with a WebSocket upgrade
    Then it is opened and answers the keep-alive ping with pong
    And the same request without a session is refused as unauthenticated
    And only an administrator's connection hears that a node or a storage scan changed

  @downloads/live-progress-push @api
  Scenario: A node's progress and a download's state change reach connected browsers
    Given a signed-in member's browser holds the live connection and a node runs a download
    When the node reports progress
    Then the browser receives that download's new bytes and speed without asking
    When the download then changes state
    Then the browser receives that the download changed

  @downloads/airkino-agent-session-health @api
  Scenario: An airkino_agent connects over WebSocket Hibernation and reflects live health
    Given a user creates an airkino_agent downloader and a node joins it with a one-time join code
    When the node opens a WebSocket session with a proof from its key and sends a ping and hello frame
    Then the hub auto-responds with pong and the downloader health check reports online while connected

  @downloads/airkino-agent-multipart-upload @api
  Scenario: An airkino_agent completes a download by uploading parts directly to S3 storage
    Given a connected airkino_agent downloader and an enabled S3 storage
    When the user starts a download targeting that downloader and storage
    Then the agent receives a task assignment with a task-scoped upload token
    When the agent reports the files it downloaded, a film with its sample and info file
    Then Airkino opens one upload session, for the film, at Movies/<Title> (<Year>) [tmdbid-<id>]/<Title> (<Year>).<ext> under the storage prefix
    And after uploading parts directly to S3, renewing part grants, and completing the upload, the download finishes with the assembled object stored

  @downloads/airkino-agent-season-pack-upload @api
  Scenario: An airkino_agent archives every episode of a season pack
    Given a connected airkino_agent downloader and an enabled S3 storage
    When the agent reports the files of a two-episode season pack, each with its file index in the torrent
    Then Airkino opens one upload per episode, at Series/<Title> (<Year>) [tmdbid-<id>]/Season 01/<Title> (<Year>) - S01E0N.<ext>
    And the download stays running until both uploads complete
    And then it is completed, with both episodes stored and each upload carrying its file index

  @downloads/submit-with-shared-downloader @api
  Scenario: A regular user downloads without configuring anything
    Given an administrator has configured an enabled downloader and a default storage
    And a regular user who has configured nothing
    When the regular user submits a download
    Then the download is accepted and runs on the shared downloader

  @downloads/only-airkino-downloader @api @web
  Scenario: Administrators can only add the Airkino downloader
    Given a signed-in administrator
    When they create a downloader
    Then only the Airkino downloader can be added, named and switched on or off and nothing more, and they receive a join token for a download node to join with
    And deleting it asks them to confirm first

  @downloads/legacy-downloaders-removed @api
  Scenario: Migrating removes external downloaders
    Given an instance with a legacy qBittorrent downloader and its past downloads
    When the instance is migrated
    Then that downloader and its downloads no longer exist, and Airkino downloaders and their downloads are untouched

  @downloads/stream-while-downloading @e2e
  Scenario: Play a film while it downloads
    Given a public-domain film the Airkino downloader is downloading
    When the user presses Play and drags the position to a part not downloaded yet
    Then playback starts within seconds and, after the drag, continues from the new position

  @downloads/stream-seek-first @usecase
  Scenario: After a drag, the part the player waits for goes up before anything else
    Given a film played while it downloads, whose node uploads its parts over a slow link
    When the user drags the position to a part not uploaded yet
    Then the node uploads the part at the new position as soon as it has it, before any later part or any part of the old position
    And the parts after it follow in the order the player reads them

  @downloads/stream-overlapping-readers @api
  Scenario: A player reading at two positions at once gets the parts of both
    Given a film played while it downloads
    When the player reads at a new position while it still reads at another, such as the start and the index at the end of the file, or a drag while the old position is still open
    Then the parts of both positions arrive, the newest position's first, and neither waits until it times out

  @downloads/stream-seek-fast @usecase
  Scenario: After a drag, the new position fills within seconds even when storing each part is slow
    Given a film played while it downloads, whose parts are already on the node
    When the user drags the position
    Then the node uploads several parts after the new position at once, so the player has enough to resume within a few seconds

  @downloads/stream-buffer-cleanup @api
  Scenario: The stream buffer is cleared once a streamed download ends
    Given a download that is being played while it downloads
    When it finishes downloading and is archived to the storage, or it is canceled
    Then its temporary pieces in the stream buffer are deleted, and playing the archived download again redirects to the storage

  @downloads/stream-archived-handoff @usecase
  Scenario: A film played while it downloads keeps playing once it is archived
    Given a film played while it downloads, whose node reports its progress while the storage finishes the last file
    When the storage finishes the file
    Then the download is completed, and the player goes on from the archived file instead of waiting on the node

  @downloads/retry-failed @web @usecase
  Scenario: A failed download shows why and can run again
    Given a download that failed while uploading to its storage
    When the user opens the Downloads page
    Then its card shows the reason it failed, with Retry and Remove
    And Retry runs it again as a new download with the same release, downloader and storage, which takes over the request it fulfils, and the failed one is removed

  @downloads/routing-order @api
  Scenario: Automatic downloads follow the administrator's downloader order
    Given an administrator has ordered the hosted downloader before a self-hosted node
    When a download is started without naming a downloader
    Then it goes to the hosted downloader
    And while it waits in the cloud's queue and the self-hosted node is online, it moves to the self-hosted node
    And a download that has already started stays where it is

  @downloads/pause-resume @api @e2e
  Scenario: A user pauses a download and resumes it later
    Given a download running on an Airkino node
    When the user pauses it
    Then it shows as paused and keeps what it downloaded
    When the user resumes it
    Then it continues where it stopped, and a hosted download first waits for its turn on the same node

  @downloads/pause-limit @api
  Scenario: A download paused too long is canceled
    Given the instance's pause limit is 30 minutes
    When a download has been paused for longer than that
    Then it is canceled

  @downloads/started-title @usecase
  Scenario: A download started from Stremio shows its title
    Given a film or an episode downloading because it was played in Stremio, with no request
    When an administrator opens Downloads › Tasks
    Then the task shows the title's name, poster and season as a requested one does, and its episode can be watched while it downloads
