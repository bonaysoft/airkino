Feature: Phone
  Airtrove is used on phones as well as on desktop, so a phone's own browser behaviour never gets
  in the way of using it.

  @phone/typing-does-not-zoom @e2e
  Scenario: Typing on a phone leaves the page where it is
    Given a member on a phone, in portrait or in landscape
    When they put the cursor in any field to type
    Then the phone's browser has no reason to zoom the page in
