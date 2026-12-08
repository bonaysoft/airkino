# ADR 0030: Airtrove is installed from its manifest and caches nothing offline

- Status: accepted
- Date: 2026-12-08

## Context

Members use Airtrove on phones as well as on desktop, and it should be installable from the
browser, so it opens from the home screen as an app of its own. A browser offers that when the
site carries a web app manifest with a name, a start URL, a standalone display mode and icons of
192 and 512 pixels. A browser no longer asks for a service worker.

The usual next step is a service worker that keeps the shell and answers from a cache while the
network is slow or gone. Airtrove's answers are private to one member: their library, their
requests, their inbox, and the session is a cookie. A cache on the device would hold one member's
answers where another member of the same household, on the same phone, could read them, and a
stale answer would show a library that no longer exists. So the choice is between a manifest alone
and a manifest with a service worker.

## Decision

1. **Airtrove is installable from a web app manifest, and no code registers a service worker.**
   Nothing is cached offline, so an installed Airtrove needs the network exactly as the web app
   does. [rule: app/no-service-worker]

## Consequences

- A member who opens the installed app with no connection sees the browser's own error page, never
  a library that is out of date.
- No private answer is written to a cache that outlives the session.
- Browsing or playing with no connection at all would need a decision of its own, because it is the
  cache of private answers that this decision refuses.
