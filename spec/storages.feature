Feature: Storage management
  An administrator can configure shared S3-compatible and cloud drive storages with encrypted credentials, optimistic concurrency, soft deletion, and live health checks.

  @storages/crud-and-health @api
  Scenario: Managing an S3-compatible storage and probing its health
    Given an authenticated administrator
    When they create an S3 storage with access credentials
    Then the storage is created with a Location header, ETag, and encrypted credentials that are never echoed
    And they can read, update with merge-patch and If-Match, probe health, and soft-delete the storage

  @storages/zpan-direct-upload @api
  Scenario: Configuring ZPan storage, probing health, and completing direct upload
    Given an authenticated administrator with an online agent downloader
    When they configure a ZPan storage with an API key, update it with merge-patch, and probe its health
    Then the API key is stored encrypted and never echoed or sent to the downloader
    And the agent can request presigned ZPan upload grants, upload directly, and complete both multipart and instant uploads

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
