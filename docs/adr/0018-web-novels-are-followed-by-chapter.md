# ADR 0018: Web novels are a kind of their own, addressed by their origin platform and followed by chapter

- Status: accepted; following a novel (decision 3) is a subscription under [ADR 0022](0022-requests-are-per-item-and-follows-are-subscriptions.md)
- Date: 2026-12-04

## Context

The owner decided on 2026-12-04 that a published novel is a book, and that a serialized web novel (小说) is a separate kind, as a series is to a film: it updates by chapter and can be followed. The owner asked how far this kind can go and whether its platforms have open APIs.

None of the five platforms considered has an open API. What each one lets a server read without signing in, as checked on 2026-12-04:

| Platform | Open API | What can be read, and how | What is closed |
| --- | --- | --- | --- |
| 起点 (Qidian) | None | The phone site `m.qidian.com` embeds its data as JSON. The book page gives the title, author and author id, cover, synopsis, category, word count, status (连载/完本), signing and the latest chapter. The catalog page gives every chapter with its volume, word count, update time and whether it is VIP. Free chapters can be read in full. | The desktop site answers with an anti-bot challenge. VIP chapters need a purchase by a signed-in reader, and their text is encrypted. |
| 晋江 (JJWXC) | None. The Android app's API answers without signing in. | `app.jjwxc.net/androidapi/novelbasicinfo` gives the title, author and author id, cover, synopsis, tags, status, size, chapter count and latest chapter. `chapterList` gives every chapter with its date, size and whether it is VIP. The web pages are GBK and give the same details. | VIP chapters need a purchase by a signed-in reader. Some chapters are locked for review. |
| 番茄 (Fanqie) | None | The book page embeds its state as JSON: title, author and author id, synopsis, status, word count, chapter count, last publish time and the chapter list. | All chapter text is drawn with a private font, so the characters a server reads are not the ones a reader sees. The app's API is signed. |
| Royal Road | None | Each fiction has an RSS feed (`/fiction/syndication/<id>`) with its ten latest chapters and their dates. | Every other page answers with a Cloudflare challenge. Chapters are free to read in a browser, but the site plants anti-copy text in them, and its terms forbid automated copying. |
| NovelUpdates | None | Nothing without a browser. | Every page answers with a Cloudflare challenge. It holds no text, only links to translations, and its value is its cross-references: the original title, the original platform and the associated names. |

Two other sources link novels across platforms:

- Bangumi's open API lists web novels as books (`type` 1) on the 小说 platform (1002), and their infobox often carries a link to the origin platform. 诡秘之主 (Bangumi 290411) links to its 起点 page, so it can be matched by that link and not by its name.
- Douban Book holds a subject for a web novel only when it is published on paper, so it describes the book, not the serial.

## Decision

1. **A novel is addressed by its origin platform's id**: `/novels/<platform>-<id>`, as `/novels/qidian-1010868264`. The platforms are `qidian`, `jjwxc`, `fanqie` and `royalroad`. The origin is the platform where the serial first appeared and is updated, so its chapter list is the one followed. A translation or a later printing is not a second novel. Bangumi and NovelUpdates are cross-references only: they link a novel to its origin id and give its other names, and never address it.
2. **AirMeta mirrors the origin platforms as JSON**, as it mirrors Douban Book (BK1): a novel by id, its chapter list, its author, search, and the charts the Novels tab opens on. It reads them at the throttle's pace and caches a novel for a day, its chapter list for an hour while it is serialized, and a finished one for weeks. Royal Road is read from its feed alone until AirMeta can read its fiction pages. AirMeta reads no chapter text.
3. **The kind is L1: details and following.** Airkino gains a Novels tab beside Books. A novel's page shows its details and chapter list and links each chapter to its origin platform, where it is read. A member follows a novel, and Airkino tells them when new chapters appear; a finished novel ends its follows. A novel's text is not got or read in Airkino.
4. **AirMeta is the outside source for web novel metadata.** Airkino reads charts, searches, catalogue pages, details and chapter lists through its unified catalogue. AirMeta manages upstream selection and credentials. 起点 and 晋江 appear as the origin of each novel and its reading links. Airkino lists the connection under AirMeta in Admin › Metadata › Sources.

## Consequences

- Airkino stores no paid chapter and works around no protection: it neither buys, decrypts nor decodes text, and it never reads a page behind a challenge. A member reads a new chapter on its platform, which keeps the kind within what each platform allows.
- Getting text (L2) was the owner's call, because the only lawful paths are a book's published edition, which Books already gets, and a free serial's chapters, which only Royal Road offers and its terms forbid copying. Fan-made TXT and EPUB packs on Chinese sites and the general book indexers carry most popular web novels, but as copies of paid text. The owner decided on 2026-12-04 that a novel's text is got as films are: through the indexers the administrator configures. That is separate work, after L1.
- Reading in Airkino (L3) follows from L2 and reuses the book reader on whatever text was got.
- AirMeta owns detection and recovery when a platform changes its page format. Airkino discovers the novel capability from AirMeta's provider listing.
