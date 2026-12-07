# ADR 0022: A request is the library's, per work; following is a subscription

- Status: accepted; replaces decision 2 of [ADR 0016](0016-music-is-got-by-request-and-filled-by-sources.md) and the following in decision 3 of [ADR 0018](0018-web-novels-are-followed-by-chapter.md); its web-novel parts are superseded by [ADR 0023](0023-airkino-drops-web-novels.md)
- Date: 2026-12-05

## Context

Films, music and books each grew their own way of wanting something, and the ways did not meet:

- A request was a member's. Two members asking for one album made two requests, each with its own approval and fulfilment.
- Following took a different form in each kind. A followed season was a flag on its request. A followed artist or author was itself a request, which never completed and made album or book requests that skipped approval, quota and never-get. A followed novel was a `novel_follows` row that made no request at all.
- Wanting was a third control beside Get it: want / watched on films, series, books and novels, like on albums and songs. Getting something did not mark it.

The owner decided on 2026-12-05 that what a member does with a work, with whoever brings new works, and with their own list are three different things, and that each has one form across every kind.

## Decision

1. **A request asks the library to hold one work.** The work is a film, a season of a series, an album, a song, or a book in one format. A request belongs to the instance: a work has at most one open (pending or approved) request, which records who made it. Their approval policy and weekly quota apply to it, they are told when it is rejected or completed, and they or an administrator may withdraw it. A member who opens a work already requested sees where that request stands and cannot make another. A rejected or withdrawn request closes, and the work can be requested again. The control is Request (请求入库). [rule: airkino/one-open-request-per-item] [rule: airkino/requests-are-the-librarys]
2. **A request is complete when the library holds the whole work.** A season that is still airing stays open, fetches its episodes as they air and completes when the season ends, so a season has no follow flag of its own. [rule: airkino/requests-are-the-librarys]
3. **Requesting marks the requester's own list.** Making a request marks a film, series or book as wanted (想看 / 想读) and likes an album or a song, unless the member already marked it. Want / watched and like stay on posters and work pages for every work, held or not, because the list is the member's and holding is the instance's. [rule: airkino/requests-are-the-librarys]
4. **Following is a subscription to whoever or whatever brings new works**: an artist, an author or a series (its new seasons). A subscription is the member's. It either tells the member about new works (`notify`, the default) or requests them (`auto`). An automatic artist or author follow gets what comes out from the day of the follow (`new`) or every earlier work as well (`all`), and an author follow also sets the formats its books are got in. The control is Follow (关注 for an artist or author, 追更 for a series), and a person page offers nothing else. [rule: airkino/follows-are-subscriptions]
5. **A subscription requests through the same path as a member.** Each work it wants is requested as its follower, under approval and quota. A work that is held or already requested is skipped; a work refused for the quota is requested at the next check. Its requests record the subscription, and ending the subscription withdraws those that have not started downloading. A subscription marks nothing on its follower's list, so following an artist's catalogue does not like every album. [rule: airkino/subscriptions-request-as-the-member]
6. **A synced outside list is an import, not a follow.** A Douban list or a Netease playlist copies a member's list from elsewhere, and its setting either marks its works on the member's list or requests them, through the same path as decision 5. A playlist's automatic requests become such a setting of the playlist, as an import list's policy already is. [rule: airkino/follows-are-subscriptions] [rule: airkino/subscriptions-request-as-the-member]
7. **Each kind's Saved tab lists its follows** beside its wanted and liked works, with the count of new works of each `notify` follow, as Books › Saved lists authors. [rule: airkino/follows-are-subscriptions]

## Consequences

- `requests` loses `follow`, `follow_scope`, `follow_format` and `follow_known_json`, gains a nullable `subscription_id`, and its open uniqueness moves from requester and work to work. Of the open requests that duplicate a work, all but the earliest are withdrawn, and each withdrawn requester has the work marked on their list.
- A `subscriptions` table replaces `novel_follows` and `media_subscriptions`. It absorbs the artist and author requests (as `auto` follows) and the followed seasons (as `auto` follows of their series). `media_subscriptions` held only playlists' automatic requests, which move to the playlist. `novel_watches` stays, as the instance's record of each novel's chapters.
- My requests lists the requests a member made; an administrator sees every request. A work a member wants that someone else requested shows on their Saved tab, not in My requests.
- Following an artist's whole catalogue on a quota can take several weeks to request, which the quota exists to allow.
