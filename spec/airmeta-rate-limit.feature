Feature: AirMeta instance identity

  @airmeta-rate-limit/request-identity @usecase
  Scenario: Metadata requests carry the identity available to this installation
    Given an installation has synced its instance ID and any active license certificate
    When it reads AirMeta metadata in a batch or directly
    Then it sends its instance ID and any current certificate only to AirMeta
    And a fresh installation can read AirMeta without either

  @airmeta-rate-limit/signed-request @usecase
  Scenario: An installation signs metadata requests with its registered instance key
    Given an installation has registered but has no license
    When it reads AirMeta metadata or follows a redirect within the AirMeta API
    Then it signs each request with its instance key
    And no instance proof is sent outside the AirMeta API
