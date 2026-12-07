# ADR 0023: Airkino drops web novels

- Status: accepted
- Date: 2026-12-05

## Context

[ADR 0018](0018-web-novels-are-followed-by-chapter.md) made the web novel (小说) a kind of its own: details, a chapter list that links to the origin platform, and following for new chapters. Getting a novel's text was left as later work, through the indexers the administrator configures.

Airkino's goal is getting media into downloaders. The kind never reached that goal, and cannot: public torrent indexers carry essentially no Chinese web novels, and only the published volumes of others, which the Books kind already covers. Without text to get, a Novels tab only mirrors another site's chapter list, at the cost of a catalogue client, a follow check that reads AirMeta every hour for each followed novel, and a source row on Admin › Metadata › Sources.

## Decision

The owner decided on 2026-12-05 that Airkino no longer offers web novels. AirMeta drops its novel catalogue and the 起点, 晋江 and DaoSearch providers in its own change.

1. **Removed from Airkino**: the Novels tab, its discover, saved and novel pages, and the `/novels` routes; the novel follows (追更 of a novel): the `novel` subject of `subscriptions`, its chapter watch (`novel_watches`) and the hourly novel check inside `check-subscriptions`; the novel catalogue API; novels in global search and in the search palette; the `new-chapter` and `novel-finished` notifications; the `check-followed-novels` background task; novel reading cards; the AirMeta novel client; and the `novel` library kind, the novel media key and the `NOVEL_PLATFORMS` of the shared contract. [rule: airkino/no-web-novels]
2. **The library kind narrows** from `movie`, `tv`, `music`, `book`, `novel` to the first four. `library.kind` has no database constraint, so this is a change of the type alone. [rule: airkino/no-web-novels]

Books are unchanged: a novel that is published as a book is found, requested and read as a book.

## Consequences

- The migration deletes members' novel data. It removes the `novel` rows of `subscriptions`, the library rows of the `novel` kind, the novel reading cards and summaries, the `new-chapter` and `novel-finished` notification deliveries and routes, the two events from each member's own channel, the `check-followed-novels` task row, and the retired `qidian`, `jjwxc` and `daosearch` add-on rows. A second, generated migration drops `novel_watches` and takes the three retired ids out of the `metadata_addons` check. Nothing is kept: a member who followed a novel is no longer told of it.
- Artist, author and series follows, requests and the other kinds' rows are untouched. A novel could never be requested, so no request changes.
- ADR 0018 is superseded. ADR 0022 stays in force for films, series, music and books; its web-novel parts (a web novel as a subject of a subscription, and `novel_watches` staying) no longer apply, as do the web-novel parts of the follow design that implements it.
- The administrator's Admin › Metadata › Sources no longer lists anything for novels, and AirMeta's listing of a `novels` provider is ignored.
