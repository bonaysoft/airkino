# ADR 0027: The web app learns of changes over one hibernating WebSocket instead of polling

- Status: accepted
- Date: 2026-12-04

## Context

Pages that follow something in flight polled the API: the downloads list, the top bar's activity, a title's availability, the administrator's node tasks and node cards, storage scans, and a book or album waiting to arrive, every 3 to 15 seconds while it ran. Each poll is a Workers request. One tab on the Downloads page with a running download made over a thousand requests an hour, which uses a large share of the Workers allowance for a household instance.

Download progress already reaches the instance as a push: nodes hold hibernatable WebSockets to the `DownloaderHub` Durable Object and report every two seconds. Only the last step, to the browser, polled.

Server-Sent Events was considered and rejected. A Worker serving an event stream from a Durable Object keeps that object awake for as long as the stream is open, and an awake Durable Object bills duration for its wall-clock time. A WebSocket accepted with the Hibernation API costs one request to open, nothing while idle, nothing for messages the object sends, and nothing for a keep-alive answered by `setWebSocketAutoResponse`.

## Decision

1. **One WebSocket per signed-in tab, accepted with the Hibernation API.** The browser opens `/api/live` once, signed in by its session, and the single `LiveHub` Durable Object accepts it with the Hibernation API and answers its keep-alive without waking. [rule: airkino/live-hub-hibernates]
2. **A change is announced where its data is written.** A module's repositories announce a write to the `LiveHub` after it succeeds, and a failed announcement never fails the write. [rule: airkino/live-events-follow-writes]
3. **An event carries ids and numbers, never titles or paths.** Progress carries its new numbers, which the page applies in place; any other change names what changed, and the page reads it again through the API and its authorization. [rule: airkino/live-events-carry-no-titles]
4. **Polling stays only as the fallback.** A page polls only while the live connection is down, and reads its data once when the connection opens or closes. [rule: airkino/pages-poll-only-while-live-is-down]

## Consequences

- With a tab open and nothing changing, the page makes no requests. While a download runs, it makes none for progress, and one round of reads per state change.
- The `LiveHub` is one object for the instance. A household instance has few tabs; if one ever has many, the connections can be spread by user across several objects without changing the protocol.
- Signing out closes the tab's connection. One whose session is revoked elsewhere, or whose member is removed, stays open until the tab closes or reconnects. Its events carry no titles, and every read it causes goes through the API's authorization.
