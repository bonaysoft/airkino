Feature: Authentication & access
  People sign in to Airkino's own accounts with an email and password or a passkey.
  There is no self-registration: the first visitor of a fresh instance creates the
  administrator, and the administrator adds everyone else.

  @auth/login-redirect @e2e
  Scenario: A logged-out visitor is sent to the login screen
    Given a visitor without a session
    When they open a protected route
    Then they are redirected to the login screen

  @auth/first-run-setup @e2e
  Scenario: A fresh instance opens on creating its administrator
    Given an instance without any account
    When a visitor opens it and creates the administrator account
    Then they are signed in as the administrator and land on the admin overview

  @auth/setup-once @api
  Scenario: The administrator can be created only once
    Given an instance that already has an account
    When someone submits the create-administrator form
    Then no account is created and they are not signed in

  @auth/sign-in-password @e2e
  Scenario: Signing in with email and password
    Given an account with a password
    When its owner signs in with that email and password
    Then they are signed in and leave the login screen

  @auth/sign-in-passkey @e2e
  Scenario: Signing in with a passkey
    Given a signed-in user who added a passkey under Settings › Account
    When they sign out and sign in with the passkey
    Then they are signed in without typing a password

  @auth/sign-in-error-is-generic @api
  Scenario: A failed sign-in does not say which field was wrong
    Given an account
    When someone signs in with an unknown email, or with the right email and a wrong password
    Then both attempts get the same error

  @auth/sign-in-lockout @api
  Scenario: Repeated failures lock the email for five minutes
    Given an account
    When five sign-ins in a row fail for its email
    Then sign-in for that email is refused, even with the right password, until five minutes have passed

  @auth/sign-in-backdrop @web
  Scenario: The sign-in screen shows what is trending, never the library
    Given TMDB is reachable
    When a signed-out visitor opens the sign-in screen
    Then public trending stills cross-fade behind the form every 8 seconds with the current title's logo
    And the stills stay still when the visitor asks for reduced motion

  @auth/sign-in-language @web
  Scenario: The signed-out pages can switch language
    Given a signed-out visitor on the sign-in, first-run or forgotten-password page
    When they switch between English and 中文
    Then the page changes language at once and this browser remembers it
    And once they sign in, their account's choice comes first, and an account with none keeps the one they picked

  @auth/password-reset-mail @api
  Scenario: A forgotten password is reset through a mailed link that lasts 30 minutes
    Given an instance with a mail sender and an account
    When its owner asks to reset the password
    Then they get a link that sets a new password within 30 minutes and is refused after that

  @auth/password-reset-needs-admin @web
  Scenario: Without a mail sender, a forgotten password goes through the administrator
    Given an instance without a mail sender
    When a user opens "Forgot password"
    Then they are told to ask the administrator to reset it

  @auth/add-member @e2e
  Scenario: The administrator adds a member, who must choose their own password
    Given a signed-in administrator
    When they add a member with an initial password
    And the member signs in with it
    Then the member must choose a new password, different from the initial one, before using Airkino

  @auth/member-blocked-until-password-changed @api
  Scenario: A member with an initial password cannot use the API
    Given a member whose password the administrator chose
    When they call the API before choosing their own password
    Then the API responds 403

  @auth/account-security @web
  Scenario: Settings › Account manages the user's own sign-in
    Given a signed-in user on Settings › Account
    When they look at their account
    Then they can change their password, add and remove passkeys, see their signed-in devices, sign out other devices, and sign out

  @auth/session-persists @e2e
  Scenario: A session survives a full page reload
    Given a signed-in user
    When they reload the page
    Then they remain signed in

  @auth/sign-out @e2e
  Scenario: Signing out ends the session
    Given a signed-in user
    When they sign out
    Then the session ends and they return to the login screen

  @auth/api-requires-session @api
  Scenario: The API refuses unauthenticated requests to protected endpoints
    Given a request without a session
    When it calls a protected API endpoint
    Then the API responds 401

  @auth/migrated-accounts @api
  Scenario: Accounts from the external-OIDC era keep their data and credentials
    Given a user, their records, a Jellyfin app password, a Stremio link and a linked Agent identity from before the migration
    When the operator gives the user a password with the migration script
    Then the user signs in with it, must replace it, and their records, app password, Stremio link and Agent tokens still work

  @auth/agent-needs-linked-account @api
  Scenario: An Agent token for an identity without an Airkino account is refused
    Given a valid DPoP access token whose subject is linked to no account
    When it calls the API
    Then the API responds 403 and creates no account

  @auth/resource-metadata @api
  Scenario: An OAuth client discovers the Resource Server authorization contract
    Given an OAuth client knows the Resource Server URL
    When it requests the protected resource metadata
    Then it receives the authorization server, supported scopes, and required DPoP capabilities

  @auth/agent-skill-discovery @api
  Scenario: An Agent discovers how to use Airkino through Realmroot
    Given an Agent client knows the Airkino origin
    When it requests the Agent Skills discovery index
    Then it receives a verifiable archive containing the Airkino Realmroot workflow

  @auth/admin-only @api
  Scenario: Admin-only endpoints are hidden from non-admin users
    Given a signed-in user without the admin role
    When they call an admin-only endpoint
    Then the API responds 403
