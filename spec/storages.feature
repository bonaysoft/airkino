Feature: Storage management
  An administrator can configure shared S3-compatible and cloud drive storages with encrypted credentials, optimistic concurrency, soft deletion, and live health checks.

  @storages/crud-and-health @api
  Scenario: Managing an S3-compatible storage and probing its health
    Given an authenticated administrator
    When they create an S3 storage with access credentials
    Then the storage is created with a Location header, ETag, and encrypted credentials that are never echoed
    And they can read, update with merge-patch and If-Match, probe health, and soft-delete the storage

  @storages/zpan-direct-upload @api
  Scenario: Authorizing a ZPan storage with OAuth, probing health, and completing direct upload
    Given an authenticated administrator with an online agent downloader
    When they authorize Airkino in ZPan for one workspace, save the ZPan storage, re-authorize it with merge-patch, and probe its health
    Then Airkino registered as a standard OAuth client, and its tokens are stored encrypted and never echoed or sent to the downloader
    And each refresh saves the refresh token ZPan rotated in
    And the agent can request presigned ZPan upload grants, upload directly, and complete both multipart and instant uploads

  @storages/zpan-quota @usecase
  Scenario: Reporting a ZPan storage's total and used capacity
    Given a ZPan storage authorized with quota read access
    When Airkino reads its storage usage
    Then the workspace's total and used bytes are reported from ZPan's quota
    And a workspace with no positive quota limit reports no total capacity

  @storages/google-drive-resumable-upload @api
  Scenario: Configuring Google Drive storage, probing health, and completing resumable upload
    Given an authenticated administrator with an online agent downloader
    When they configure a Google Drive storage with OAuth refresh credentials and probe its health
    Then the refresh token is stored encrypted and never echoed or exposed to the downloader
    And the agent receives a Resumable Upload Location URI with Content-Range part grants and completes the upload

  @storages/onedrive-upload-session @api
  Scenario: Configuring OneDrive storage, probing health, and completing upload session
    Given an authenticated administrator with an online agent downloader
    When they configure a OneDrive storage with OAuth refresh credentials and probe its health
    Then the refresh token is stored encrypted and never echoed or exposed to the downloader
    And the agent receives a Microsoft Graph uploadUrl with Content-Range part grants and completes the upload

  @storages/scan-unidentified-files @usecase
  Scenario: A scan keeps each video file it could not identify
    Given a storage folder with videos TMDB knows, a video it does not, and a file that is not a video
    When an administrator scans the folder
    Then the scan counts the unidentified video and records it with the title its name gives, whether TMDB has a likely match, and what the storage reports about the video
    And a later scan does not offer it again once it was skipped

  @storages/match-unidentified-files @api
  Scenario: Matching an unidentified file moves it into the library
    Given a scan left two video files it could not identify
    When the administrator asks for the system's guesses for one and matches it to a TMDB film, and skips the other
    Then the matched file joins the library and plays as that film in Jellyfin clients
    And neither file is offered again by the next scan, and members cannot reach the workspace

  @storages/capacity-by-kind @web
  Scenario: Storage cards show what fills each storage
    Given an administrator with a drive that reports its quota and holds films, series and unidentified files
    When they open Admin › Storages
    Then each card shows the space each kind of content takes in its own colour, and the free space
    And a storage that is nearly full is marked, and a storage with unidentified files links to the match workspace

  @storages/match-workspace @web
  Scenario: The match workspace pairs files with the system's guesses
    Given unidentified files from a scan
    When an administrator opens the match workspace
    Then the files are listed on the left, those with a guess marked, and the selected file's guesses on the right with poster and reason
    And matching or skipping a file removes it from the list and selects the next one

  @storages/add-storage-wizard @web
  Scenario: Adding a storage through the guided right-side drawer
    Given an administrator on Admin › Storages
    When they open Add storage, pick a cloud drive or S3 provider preset, follow its setup guide to enter credentials, choose a destination folder, and finish
    Then the storage is created with provider-appropriate defaults and its connection is probed automatically
    And the completion step offers a direct action to scan existing media
    And the drawer stays on the completion step until they close it, rather than starting another storage
    And ZPan is the first cloud drive, connecting to the official ZPan unless another address is set under the advanced options

  @storages/rclone-import @web
  Scenario: Importing storage credentials from an rclone configuration
    Given an administrator in the Add storage drawer
    When they paste an rclone configuration section for an S3 or cloud drive remote
    Then the drawer detects the provider, pre-fills its name and credentials, and advances to the connection step

  @storages/empty-state @web
  Scenario: The empty storages page shows a single Add storage action
    Given an administrator with no storages configured
    When they open Admin › Storages
    Then the empty state explains that no storages are connected and offers one Add storage button
    And clicking it opens the Add storage drawer

  @storages/s3-capacity-limit @api
  Scenario: Configuring an optional capacity limit for an S3 storage
    Given an authenticated administrator
    When they create an S3 storage with a capacity limit, update it, and clear it
    Then usage reporting exposes the configured total and used bytes while set and returns null once cleared
    And non-positive values or capacity limits on non-S3 storages are rejected with 422

  @storages/s3-capacity-limit-ui @web
  Scenario: Editing and displaying an S3 storage capacity limit in Admin › Storages
    Given an administrator on Admin › Storages
    When they set, edit, or clear the optional capacity limit on an S3 storage
    Then the card shows total space, free space, and nearly-full warnings when a limit is configured
    And invalid values are rejected inline before saving
