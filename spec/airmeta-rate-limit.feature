Feature: AirMeta instance identity

  @airmeta-rate-limit/request-identity @usecase
  Scenario: Metadata requests carry the identity available to this installation
    Given an installation has synced its instance ID and any active license certificate
    When it reads AirMeta metadata in a batch or directly
    Then it sends its instance ID and any current certificate only to AirMeta
    And a fresh installation can read AirMeta without either
