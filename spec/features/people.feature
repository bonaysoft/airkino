Feature: People
  A person's page shows who they are and what they directed or acted in, and what of it the library holds.

  @people/roles @web
  Scenario: Directing and acting credits are separate
    Given a person who directed some titles and acted in others
    When the user opens their page
    Then the page shows how many titles they directed, acted in, and how many the library holds
    And Directed lists only what they directed, and Acted only what they acted in, with the character they played

  @people/only-in-library @web
  Scenario: Only what is in the library
    Given a person page
    When the user turns on "Only in my library"
    Then only the titles the library holds are listed

  @people/one-read @api
  Scenario: A person's page is read once
    When a member opens a person
    Then their details and credits come from one read of the metadata service
