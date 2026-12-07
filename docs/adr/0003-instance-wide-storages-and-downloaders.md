# ADR 0003: Storages and downloaders belong to the instance

- Status: accepted
- Date: 2026-12-01

## Context

Storages and downloaders were owned by each user: every row carried a `user_id`, each user had their own default storage, and a member had to configure both before any download could run. Most members of a household instance want media, not infrastructure, and a storage or a node is something one person sets up for everyone.

## Decision

1. **Storages and downloaders belong to the instance, not to a member.** Their rows carry no owner, the administrator manages them, and every member's downloads use them. [rule: airkino/storages-and-downloaders-are-instance-wide]

## Consequences

- A member who wants media the instance does not hold asks for it with a request rather than with a storage of their own.
- Storages and downloaders that used to belong to different users appear side by side to the administrator, with no record of their former owner.
