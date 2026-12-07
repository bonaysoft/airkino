# ADR 0024: One catalog of items

- Status: accepted
- Date: 2026-12-05
- Issue: [#292](https://github.com/bonaysoft/airkino/issues/292)

## Context

The schema had 71 tables of its own beside the `jf_` tables of `@tftt/airfin-core`. Three causes accounted for most of them.

- **No table said what a work is.** 29 `*_key` text columns pointed at works without a foreign key, and the card shown for a work was stored in six places.
- **Films, music and books each had their own model.** The library, a member's saved works, watched state and playlists were each written three times, and kept in step by copying between them.
- **One mechanism was built once per feature.** Job, lease and retry state sat in more than ten tables, and settings in nine.

## Decision

1. **Every work the instance has a reason to know is one item, a row of `jf_media_items`**, for every kind. It carries its own card and its outside ids; the library is the items that have files in `jf_media_files`, written by one indexing path. A member's state on an item is its `jf_user_playback` row, a playlist is a `jf_custom_lists` list, and everything else refers to an item by `item_id`. [rule: airkino/one-catalog-of-items]
2. **Each mechanism has one table.** Settings are keys of `site_settings` and `user_settings`, queued or leased runs are rows of `jobs`, and short claims are rows of `leases`. [rule: airkino/one-table-per-mechanism]
3. **A media kind is one strategy, with one face in each module that needs it.** Video, music and book each implement the library's, acquisition's and requests' kind, `composition.ts` assembles the three faces, and use cases ask the kind. [rule: airkino/media-kinds-are-strategies]

## Consequences

- airfin-core took a major version: the new item types, virtual items left out of client listings, the outside-id child table and the text location on `jf_user_playback`.
- Saved works appear as favourites in Jellyfin clients, and music and books appear there too.
- The migrations were replaced by one baseline generated from the final schema.
