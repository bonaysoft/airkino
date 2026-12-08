Feature: Authentication & access
  People sign in to Airtrove's own accounts with an email and password or a passkey.
  There is no self-registration: the first visitor of a fresh instance creates the
  administrator, and the administrator adds everyone else.

  @auth/login-redirect @e2e
  Scenario: A logged-out visitor is sent to the login screen
    Given a visitor without a session
    When they open a page that needs a session
    Then they are taken to the login screen

  @auth/first-run-setup @e2e
  Scenario: A fresh instance opens on creating its administrator
    Given an instance without any account
    When a visitor opens it and creates the administrator account
    Then they are signed in as the administrator and land on the onboarding page

  @auth/setup-once @api
  Scenario: The administrator can be created only once
    Given an instance that already has an account
    When someone submits the create-administrator form
    Then no account is created and they are not signed in

  @auth/no-self-registration @api
  Scenario: Nobody creates an account for themselves
    Given an instance with an administrator
    When a visitor signs themselves up with an email and a password
    Then no account is created, and only the administrator can add them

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
    Given the metadata service is reachable
    When a signed-out visitor opens the sign-in screen
    Then public trending stills cross-fade behind the form every 8 seconds with the current title's logo
    And the stills stay still when the visitor asks for reduced motion

  @auth/sign-in-credit @web
  Scenario: The sign-in screen credits Airtrove and links its source
    Given a signed-out visitor on the sign-in screen
    Then a credit at the bottom of the screen opens Airtrove's source repository on GitHub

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
    Then the member must choose a new password, different from the initial one, before using Airtrove

  @auth/member-blocked-until-password-changed @api
  Scenario: A member with an initial password can do nothing else until they choose their own
    Given a member whose password the administrator chose
    When they try to use Airtrove before choosing their own password
    Then they are refused

  @auth/account-security @web
  Scenario: A member manages their own sign-in methods and devices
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
  Scenario: Nothing but sign-in is served without a session
    Given a visitor without a session
    When they ask Airtrove for anything that needs an account
    Then they are refused as not signed in

  @auth/agent-tokens-refused @unit
  Scenario: Only an account's session opens Airtrove
    Given a caller that brings an access token from another service and no session
    When it asks Airtrove for anything that needs an account
    Then it is refused as not signed in, without being invited to bring a token

  @auth/admin-only @api
  Scenario: A member who is not an administrator is refused what only administrators may do
    Given a signed-in member who is not an administrator
    When they try to read or change something only administrators manage, such as storages, nodes or notification channels
    Then they are refused

  @auth/admin-pages-hidden @web
  Scenario: A member who is not an administrator sees no administration
    Given a signed-in member who is not an administrator
    When they open the app, on a desktop or a phone
    Then the Admin group is not in their navigation, and its pages refuse them
