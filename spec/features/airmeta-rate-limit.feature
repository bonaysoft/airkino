Feature: AirMeta instance identity

  @airmeta-rate-limit/request-identity @usecase
  Scenario: Metadata requests carry the identity available to this installation
    Given an installation has synced its instance ID and has an active license certificate but cannot sign requests
    When it reads AirMeta metadata in a batch or directly
    Then it sends its instance ID and current certificate only to AirMeta
    And a fresh installation can read AirMeta without either

  @airmeta-rate-limit/signed-request @usecase
  Scenario: An installation signs metadata requests with its registered instance key
    Given an installation has registered and can sign with its instance key
    When it reads AirMeta metadata or follows a redirect within the AirMeta API
    Then it signs each request with its instance key regardless of whether it has a certificate
    And no instance proof is sent outside the AirMeta API
