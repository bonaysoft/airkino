# ADR 0031: An invitation is an emailed link that spends itself

- Status: accepted
- Date: 2026-12-09

## Context

An administrator adds members, and Airtrove has no self-registration. Adding someone directly hands
the administrator a password to pass on out of band, and that password is one the administrator
chose, so it is one they can guess again later. Pro offers the other way: the person is invited by
email and chooses their own password, which nobody else ever sees.

A link is a bearer credential that arrives in an inbox. It can be forwarded, it sits in mail
archives, and a mail client may prefetch it, so it has to be short-lived, usable once, and useless
to anyone who reads the database.

The members list, the member limit and each member's request policy are all keyed by a row in
`users`. An invitation that held only an address would be invisible there until it was accepted,
so an administrator could invite past the edition limit and would not see who is still expected.

## Decision

1. **An invitation creates the member up front, with a password nobody is told.** The account opens
   only through its link, so the member takes their place in the list and against the limit at once,
   and the administrator sees who has not joined yet. [rule: app/invitation-creates-the-member]
2. **A link is a random token, stored only as its hash, spent when the password is set, and good for
   seven days.** Reading the database yields no working link, and a link that was already used
   answers that it is no longer usable. [rule: app/invitation-links-are-spent]

## Consequences

- A member has one invitation that can still be used: sending it again replaces the earlier one, so
  an address that was mistyped cannot leave a working link behind.
- The administrator is shown the link as well as the address it went to, because a self-hosted
  instance may have no mail sender, and the link is then the only way to deliver the invitation.
- Cancelling an invitation removes the member it made, so it leaves neither a member who cannot sign
  in nor an unused seat.
- An invited member appears in Admin › Users as waiting for their password, and their devices,
  requests and quotas stay empty until they join.
- A member who resets a forgotten password by email can join without spending the invitation; the
  link stays usable until it expires or a new one is sent, and then only sets a new password.
- An instance with no mail sender can still invite on Pro, and the answer says whether the mail was
  sent, so the dialog can say which happened.
