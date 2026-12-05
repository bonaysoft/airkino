Feature: Follows
  Following is a subscription to whoever or whatever brings new works (ADR 0022): an artist, an
  author or a series. One Follow control does it on each of their pages, and each kind's Saved tab
  lists what the member follows.

  @follows/choice @web
  Scenario: Follow on an artist, author or series page tells of new works or requests them
    Given a member on an artist's, an author's or a series' page they do not follow
    When they choose Follow (关注 for an artist or author, 追更 for a series)
    Then being told of new works is chosen, and requesting them can be chosen instead
    And requesting an artist's or author's works asks whether earlier ones are requested too, and an author's which formats
    And once followed, Follow shows that it is followed and how, and can change that or stop following
    And no page creates a request for an artist or an author

  @follows/saved @web
  Scenario: Each kind's Saved tab lists its follows with their new works
    Given a member follows series, artists and authors, some with new works
    When they open the Saved tab of Films & Series, Music or Books and choose its follows
    Then each follow of that kind is listed with how many new works a follow that tells has, or what a requesting follow gets
    And each opens its page, and opening it clears its new works
    And each can be changed or stopped from the list
