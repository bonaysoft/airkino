# ADR 0022: A request is the library's, per work; following is a subscription

- Status: accepted
- Date: 2026-12-05

## Context

Films, music and books each grew their own way of wanting something, and the ways did not meet. A request was a member's, so two members asking for one album made two requests, each with its own approval and fulfilment. Following took a different form in each kind: a followed season was a flag on its request, and a followed artist or author was itself a request that never completed and made requests that skipped approval and quota.

## Decision

1. **A request asks the library to hold one work, and belongs to the instance.** A work has at most one open request, which records who made it; their policy and quota apply to it. [rule: airkino/one-open-request-per-item]
2. **A request is complete when the library holds the whole work**, so a season still airing stays open and needs no follow flag of its own. [rule: airkino/requests-complete-when-held]
3. **Following is a member's subscription to whatever brings new works**: an artist, an author or a series, and an outside list or synced playlist. A subscription is not a request; it tells the member about new works or requests them. [rule: airkino/follows-are-subscriptions]
4. **A subscription requests through the same path as its member**, under their approval and quota, skipping works held or already requested. [rule: airkino/subscriptions-request-as-the-member]

## Consequences

- My requests lists the requests a member made; a work a member wants that someone else requested shows on their Saved tab.
- Following an artist's whole catalogue on a quota can take weeks to request, which the quota exists to allow.
