# ADR 0026: The inbox takes the bell

- Status: accepted
- Date: 2026-12-06

## Context

Airkino told people what happened only through outside channels (Telegram, Bark, email and the rest). A member who bound none heard nothing, and an administrator heard only what the event × channel matrix routed to a channel. The top bar carried two other things that looked like messages and were not: the bell, which listed release searches the browser kept running after their dialog closed and announced their results later, and the Activity pill, which showed the member's downloads in flight. Neither kept anything, and both competed with each other for the same corner.

## Decision

1. **Every member has an inbox, and every notification reaches it.** `notify()` writes the inbox of whom the event concerns before it routes the event to any channel: an event about a member goes to that member, an event for administrators goes to every administrator, and a failed download goes to both. Neither the matrix nor a member's own channel decides it, and a member cannot turn it off. Outside channels stay, as a copy pushed to a phone. [rule: airkino/inbox-takes-every-notification]
2. **The inbox keeps the notification, not its text.** A message stores the event and its payload and is written in the reader's language when read, with a path to the page it is about. New episodes of one season within the hour update one unread message, as they make one delivery on a channel. [rule: airkino/inbox-takes-every-notification]
3. **The inbox is bounded**: 90 days, and the newest 500 messages of each member, purged by the maintenance task. [rule: airkino/inbox-takes-every-notification]
4. **The bell in the top bar is the inbox, and nothing else is there.** A release search runs inside its dialog and ends when the dialog closes, so no search outlives the page that started it. The Activity pill is removed: how downloads are going is read on My requests. [rule: airkino/top-bar-holds-only-the-inbox]
5. **What is told is what someone waits for or must act on.** Work a person started that finishes later tells them its outcome; a scheduled maintenance run tells nobody, and its failures reach administrators through the health alert and Admin › Background tasks. [rule: airkino/inbox-takes-every-notification]

## Consequences

- One table, `inbox_messages`, owned by notifications; it finds the administrators through identity, which notifications already uses.
- `inbox.changed` joins the live events. It goes only to the open pages of the members whose inbox changed, each connection to `LiveHub` being tagged with its member.
- A member with no channel bound still learns that a request is ready.
