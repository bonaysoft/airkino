Feature: Instance
  The settings of the whole instance, kept on Admin › Instance, and the overview of how it fits together.

  @instance/site-origin-from-first-administrator @unit
  Scenario: The site address is the first signed-in administrator's until one changes it
    Given an instance with no site address fixed by its deployment and none saved
    When anonymous requests reach it, and then a signed-in administrator's request does
    Then each anonymous request uses its own address without saving it, the administrator's address is saved, and later requests on other hosts keep it

  @instance/site-origin-changed @api
  Scenario: An administrator changes the site address to another HTTPS address
    Given an instance whose site address the first administrator's visit set
    When an administrator saves another HTTPS address in Admin › Instance
    Then the instance uses it from the next request, and anything but an HTTPS address is refused

  @instance/site-origin-fixed-by-deployment @api
  Scenario: A site address fixed by the deployment cannot be changed
    Given an instance whose deployment fixes its site address
    When an administrator opens Admin › Instance
    Then the address is shown as set by the deployment and cannot be changed there

  @instance/site-address-warns-passkeys @web
  Scenario: Changing the site address warns that passkeys are bound to it
    Given an administrator on Admin › Instance
    When they change the site address
    Then they are warned that passkeys work only on the address they were made on, before it is saved

  @instance/settings-kept @unit
  Scenario: Instance settings are kept, and an invalid value saves nothing
    Given an administrator
    When they save the mail sender, the Trakt app, music tags or the Stremio stream limit
    Then each is kept, the Trakt client secret sealed and never shown back
    And an invalid value saves nothing

  @instance/settings-apply-at-once @api
  Scenario: A saved instance setting applies from the next request
    Given an administrator who saves the mail sender, the Trakt app, music tags and the Stremio stream limit
    When the next request comes in
    Then it uses them, without a redeploy

  @instance/secret-generated @unit
  Scenario: An instance runs without any secret configured
    Given an instance deployed without a secret of its own
    When it first needs a secret
    Then it makes one once and keeps it, and every request derives the same independent secret for each purpose from it

  @instance/overview-marks-missing-setup @web
  Scenario: The overview shows each service's state and leads to setup for a missing one
    Given an instance with members and metadata sources, but no storage, download node or indexer
    When an administrator opens Admin › Overview
    Then each service it has shows its state with a link to manage it, and each member when they were last active
    And each missing service is marked as needing setup and links to its settings

  @instance/overview-shows-activity @web
  Scenario: The overview shows work as it happens
    Given recent service activity and a download reporting an upload to storage
    When the administrator watches the overview
    Then the latest activity is named and its connection briefly lights up
    And the upload connection shows activity while the task is transferring, and quiet connections stay still
