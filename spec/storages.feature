Feature: Storage management
  A user can configure S3-compatible storages with encrypted credentials, optimistic concurrency, soft deletion, and live health checks.

  @storages/crud-and-health @api
  Scenario: Managing an S3-compatible storage and probing its health
    Given an authenticated user
    When they create an S3 storage with access credentials
    Then the storage is created with a Location header, ETag, and encrypted credentials that are never echoed
    And they can read, update with merge-patch and If-Match, probe health, and soft-delete the storage
