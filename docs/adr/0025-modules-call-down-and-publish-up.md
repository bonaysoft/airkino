# ADR 0025: Modules call down and publish up

- Status: accepted; replaces decision 10 and the module table of [ADR 0024](0024-one-catalog-and-modules.md), and the assembly sentence of its decision 9
- Date: 2026-12-06
- Issue: [#292](https://github.com/bonaysoft/airkino/issues/292)

## Context

ADR 0024 cut the server into ten modules in one line, each importing only those before it. The cut holds for imports, and three things under it do not hold.

- **A module asks a later one for answers.** Seven ports are declared by an earlier module and filled by `composition.ts` from a later one. Three of them only report that something happened (`downloadEvents`, `hostedDownloads`, and `unfiledUploads`, which retries what a report failed to do). Four ask a question: `downloadRequests`, `itemKeepers`, `editionUsage` and `downloaderRouting`. A module that needs a later module's answer depends on it, whatever its imports say.
- **A repo reads or writes a table of a module it may not import.** The library's sweep reads `requests`. Acquisition reads `requests` to find who a download is for. Identity deletes a removed member's rows of `jf_user_playback` and `jf_custom_lists`, and reads the first for the members page.
- **Code that reads several modules sits in whichever module comes late enough.** The members page, the live events and the assembly of the media kinds are in requests, and what counts against a limit is in discovery, whose stated purpose is public pages.

The line is the cause of the third and hides the first two. Notifications, metadata and storage do not depend on each other, and the line orders them anyway. It gives code that reads several modules no home except the last module in the line.

## Decision

1. **The server is cut twice and no further.** A module is one independent piece of the business, and inside it the code is layered: `domain/`, `usecases/`, `repos/`, `gateways/`, `providers/`, `http/`. A module is not divided again by feature. One that holds two independent pieces becomes two modules. [rule: airkino/module-boundaries]
2. **Two pieces of code are separate modules only when at most one of them needs the other.** Needing means calling it, reading its tables, or requiring its answer through a port. When each needs the other, either they are one module or the design changes until one of them stops needing the other. [rule: airkino/module-boundaries] [rule: airkino/ports-filled-from-used-modules]
3. **Each module names the modules it uses.** The table below replaces the line, and dependency-cruiser enforces it. The uses form no cycle. [rule: airkino/module-boundaries]
4. **A module calls the modules it uses, through their `index.ts`.** A call is synchronous and typed, in the same Worker; modules do not reach each other over HTTP, which would spend a request of the owner's quota per call. An `index.ts` exports the operations and types other modules use, not the module's use cases wholesale. [rule: airkino/module-boundaries]
5. **A module tells the modules it does not use by publishing an event.** An event states what happened, in the past tense, with the ids needed to act on it. Its type is declared by the publisher. `composition.ts` lists the subscribers of each event, in order, and that list is the only place a publisher and its subscribers meet. [rule: airkino/events-publish-up]
6. **An event is delivered in the request that published it.** Subscribers run in the listed order after the publisher's write. A subscriber's failure does not fail the publisher: it is recorded as a row of `jobs` and retried from there, so nothing subscribed is lost, and state across modules is consistent once the subscribers have run, not at the publisher's write. [rule: airkino/events-publish-up]
7. **A port is filled only from a module its owner uses, or from the runtime** (a queue, a Durable Object, the mailer). A port filled from a module the owner does not use is a hidden dependency and is not allowed. This removes the seven ports of the Context. [rule: airkino/ports-filled-from-used-modules]
8. **A table is written by one module.** A repo may read a table of a module its own module uses, in a join that would otherwise cost a query per row ([ADR 0020](0020-views-read-what-the-instance-keeps.md)). It never reads a table of a module it does not use. A test checks what every repo reads and writes, through the schema tables it imports, its drizzle inserts, updates and deletes, and its raw SQL, against the owners of the tables and the table below. [rule: airkino/table-ownership]
9. **One module composes the others: `views`**, which replaces discovery. It uses every module, no module uses it, and it keeps no table. It holds what a screen or a client is shown from several modules: the home page, search, the calendar, a work's pages, Stremio's catalogue and streams, the members page and the edition summary. Its routes read, and a write goes to the module that owns the data. A live event sent to open pages is not composed: the module whose repository changed sends it through platform's LiveHub, which every module uses. [rule: airkino/views-only-read] [rule: airkino/module-boundaries]
10. **The three faces of a media kind are assembled in `composition.ts`**, as decision 9 of ADR 0024 said, not in the requests module. [rule: airkino/media-kinds-are-strategies]

| Module | Is for | Uses | Publishes |
| --- | --- | --- | --- |
| platform | the site's settings, secrets, jobs, leases, the event list, the edition and the license | — | `license.synced` |
| identity | accounts, members, client credentials, member settings | platform | `member.removed` |
| notifications | channels, the event matrix, deliveries | platform, identity | — |
| metadata | the outside sources an administrator sees, AirMeta and the providers read through them | platform, identity | — |
| storage | storage backends and opening a stored file | platform | — |
| library | items, their files, storage scans, subtitles | platform, identity, notifications, metadata, storage | `file.filed` |
| shelf | a member's state on items: saved, played, position, song lists, playlists, collections, book places, annotations | platform, identity, metadata, library | — |
| acquisition | indexers, music sources, downloaders and nodes, downloads, uploads | platform, identity, notifications, metadata, storage, library, shelf | `download.completed`, `download.failed`, `download.archived` |
| requests | requests, their fulfilment and quotas | platform, identity, notifications, metadata, library, shelf, acquisition | `request.completed`, `request.withdrawn` |
| subscriptions | follows, lists, synced playlists, connected accounts | platform, identity, notifications, metadata, library, shelf, acquisition, requests | — |
| views | what is shown from several modules | all | — |

Shelf is cut from the library because it needs the library and the library does not need it: an item and its files exist whether or not a member saved it. The `jf_` tables are divided by that line, `jf_user_playback`, `jf_playback_history`, `jf_user_preferences`, `jf_custom_lists` and `jf_custom_list_items` to shelf, with `book_annotations`, and the rest to the library, and "the only module that touches `jf_` tables" no longer describes either.

## Consequences

Each hidden dependency of the Context ends in one of three ways.

| Today | Becomes |
| --- | --- |
| `downloadEvents` (acquisition, filled from requests) | `download.completed`, `download.failed` and `download.archived`. The library files an archived file and publishes `file.filed`; requests settles on `file.filed`, `download.completed` and `download.failed`; notifications are sent by the subscriber that knows whom to tell. |
| `unfiledUploads` (library, filled from acquisition) | Removed. Filing that fails is the library's subscriber failing, retried from `jobs`. |
| `hostedDownloads` (platform, filled from acquisition) | Acquisition subscribes to `license.synced` and provisions or ends the hosted downloader. What the cloud refused, or why provisioning failed, is acquisition's to store, and the sync answers with that failure. |
| `downloadRequests` (acquisition, filled from requests), and acquisition reading `requests` | Requests checks a request before it starts a download and passes what the download needs of it: the member it is for and the grade of the release. Acquisition keeps `downloads.request_id` as a reference it does not follow, and on `request.withdrawn` stops fetching that request's downloads for its requester. |
| `itemKeepers` (library, filled from subscriptions), and the library reading `requests` | The sweep of unreferenced virtual items runs in views: the library lists candidates, each module that refers to items says which it keeps, and the library removes the rest. |
| `editionUsage` (platform, identity, notifications, filled from discovery) | A module passes its own count when it asks platform whether one more is allowed. The edition summary, which shows every count, is composed in views. |
| `downloaderRouting` (platform, filled from acquisition) | The order of downloaders is acquisition's setting, shown and changed by acquisition's route. |
| Identity deleting and reading `jf_` rows | Identity publishes `member.removed`; shelf deletes the member's rows. The members page is composed in views. |
| Members page, live events, media-kind assembly in requests; limit usage in discovery | Views; the module that owns each changed repository, through platform's LiveHub; `composition.ts`; and each module, with the edition summary in views. |

- The public pages now in metadata (books, authors, artists, charts, sign-in backdrops) move to views; metadata keeps the sources and the providers.
- `shared/types.ts` is split by module, one file each, as ADR 0024 said and the code did not do.
- A request no longer completes in the same write as its download: it completes when the library's and the requests' subscribers have run, which is the same request unless one of them fails and is retried.
- Adding a media kind still touches the library, acquisition and requests, one face each.
- No table is added. `jobs` gains the kind an event's failed subscriber is retried under.
