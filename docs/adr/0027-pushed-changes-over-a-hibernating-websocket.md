# ADR 0027: The web app learns of changes over one hibernating WebSocket instead of polling

- Status: accepted
- Date: 2026-12-04

## Context

Pages that follow something in flight polled the API: the downloads list, the top bar's activity, a title's availability, the administrator's node tasks and node cards, storage scans, and a book or album waiting to arrive, every 3 to 15 seconds while it ran. Each poll is a Workers request. One tab on the Downloads page with a running download made over a thousand requests an hour, which uses a large share of the Workers allowance for a household instance.

Download progress already reaches the instance as a push: nodes hold hibernatable WebSockets to the `DownloaderHub` Durable Object and report every two seconds. Only the last step, to the browser, polled.

Server-Sent Events was considered and rejected. A Worker serving an event stream from a Durable Object keeps that object awake for as long as the stream is open, and an awake Durable Object bills duration for its wall-clock time. A WebSocket accepted with the Hibernation API costs one request to open, nothing while idle, nothing for messages the object sends, and nothing for a keep-alive answered by `setWebSocketAutoResponse`.

## Decision

1. **One connection per signed-in tab.** The browser opens the live WebSocket at `/api/live` once, signed in by its session. The route hands it to the single `LiveHub` Durable Object, which accepts it with the Hibernation API and tags it `members`, plus `admins` for an administrator. The browser sends `ping` every 30 seconds, answered `pong` without waking the object, and reconnects with backoff. [rule: airkino/live-hub-hibernates]
2. **Events are written where the data is written.** The repositories whose changes open pages follow are wrapped by their module's `live-events.ts`, so a write announces itself to the `LiveHub` after it succeeds. A failed announcement never fails the write. [rule: airkino/live-events-follow-writes]
3. **Progress carries numbers; everything else says what changed.** A write that moves only a running download's bytes, speeds or stage sends `download.progress` with the new numbers, which the page applies to its cached data in place, so progress costs no API request. Every other write sends `download.changed`, `request.changed`, `storage-scan.changed` or `downloader.changed`, and the page reads the affected lists again through the API, which applies the usual authorization. Changes to scans and downloaders go to administrators only. [rule: airkino/live-events-follow-writes]
4. **Progress is thinned at the source.** A download's progress goes out at most every five seconds. After a publish finds no browser connected, progress is not sent for 30 seconds, while state changes still are. Each publish is a Durable Object request, not a Workers request. [rule: airkino/live-events-follow-writes]
5. **Polling stays as the fallback.** Every page keeps its polling rule and applies it only while the live connection is down. When the connection opens or closes, the page reads its data once so it is current and polling stops or resumes. [rule: airkino/pages-poll-only-while-live-is-down]
6. **Download and request events go to every member.** A title's availability shows downloads whoever started them, so every member needs them. An event carries ids and byte counts, never titles or paths. [rule: airkino/live-events-follow-writes]

## Consequences

- With a tab open and nothing changing, the page makes no requests. While a download runs, it makes none for progress, and one round of reads per state change.
- The `LiveHub` is one object for the instance. A household instance has few tabs; if one ever has many, the connections can be spread by user across several objects without changing the protocol.
- Signing out closes the tab's connection. One whose session is revoked elsewhere, or whose member is removed, stays open until the tab closes or reconnects. Its events carry no titles, and every read it causes goes through the API's authorization.
