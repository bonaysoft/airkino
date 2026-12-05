Feature: AirMeta instance identity

  @airmeta-rate-limit/request-identity @usecase
  Scenario: Metadata requests carry the identity available to this installation
    Given an installation has synced its instance ID and any bound-account credential
    When it reads AirMeta metadata in a batch or directly
    Then it sends its instance ID and any current credential only to AirMeta
    And a fresh installation can read AirMeta without either
