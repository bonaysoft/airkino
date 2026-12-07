# ADR 0014: Downloads are scheduled in two layers, and the cloud starts hosted tasks

- Status: accepted
- Date: 2026-12-03
- Supersedes: in [ADR 0007](0007-download-nodes-join-instances-and-cloud-licensing.md), decision 5 where the cloud enforces limits only by aborting tasks, and decision 1 where an instance assigns every task to a node; in [ADR 0008](0008-hosted-download-is-a-cloud-service.md), Contract 4's "the instance's one attachment" bound to one node, and decision 4's promise that the task protocol changes only compatibly, for this change; in [ADR 0011](0011-instances-belong-to-cloud-accounts.md), decision 4's reliance on aborts for the concurrent-task limit

## Context

The cloud is not on the path by which a hosted task starts. The instance sends `task.assign` straight to the node, the node starts at once, and the cloud learns of the task from its first `usage.report`, up to 15 seconds later. The cloud then ranks the account's running tasks by when it first saw them and aborts every task past `hosted_download.concurrent_tasks` with `quota_exceeded`. Nothing waits for a free slot: an extra task downloads for a few seconds, its bytes count against the month, and it is deleted.

The instance cannot do this counting for the cloud. The limit is the account's, and an account spans several instances and nodes, so an instance sees neither the other instances' tasks nor what the nodes actually run. A Stremio stream that was aborted this way was retried by the player, and each retry started another attempt; a local check of the hosted concurrency was added to stop that, which refuses a download the cloud would have let wait and still miscounts.

The instance holds one `airkino_cloud` downloader, bound to one node key, and the cloud keeps one attachment per instance and account, joined to one node. An instance cannot grow past one node, and the cloud cannot keep free accounts from taking the capacity paid accounts need.

A node already keeps two kinds of connection: one session per attachment to that instance's `DownloaderHub`, which carries task frames and stream pieces, and one channel to the cloud's session object for that node, which carries joins, usage and aborts. The cloud therefore already has a trusted way to command a node, and the instance already has the only copy of what a task downloads.

The owner settled the model on 2026-12-03, after GitHub Actions' hosted and self-hosted runners: the instance decides which of its downloaders takes a download, the cloud decides when and where a hosted task runs, a task that cannot run yet waits instead of being refused, and a running task is never taken away from its user to make room for another.

## Decision

1. **Scheduling has two layers that do not reach into each other.** The instance routes each download to one of its downloaders. The cloud schedules the hosted tasks it is given: when each starts and on which node. The instance never counts hosted capacity, and the cloud never sees a self-hosted task. [rule: airkino/routing-is-the-instances]
2. **Routing is the administrator's.** A download either names its downloader or is automatic. An automatic download goes to the first enabled downloader, in an order the administrator sets in the instance settings (the hosted downloader first until it is changed), that can take it; a live stream considers only node downloaders. A download waiting in the cloud's queue may be withdrawn and routed to the next downloader in that order; once it has started, it stays where it is. [rule: airkino/routing-is-the-instances]
3. **The cloud starts hosted tasks; the instance supplies them.** The instance submits a hosted task to the cloud by its ids alone. When the task's turn comes, the cloud picks a node and tells it to start that download over its channel, and the node claims the task from the instance over its session. A hosted node runs only tasks the cloud told it to start, so no instance can bypass the queue, and the cloud never sees what a task downloads. [rule: airkino/hosted-tasks-are-claimed]

The fourth decision is the cloud's queue, recorded with its implementation in Keel's ADR 0004: a hosted task waits because the account is at its `hosted_download.concurrent_tasks` or the node pool has no room, and waiting tasks start paid accounts first, in arrival order within each tier.

5. **No running task is preempted.** A task keeps its place until it ends, its user pauses it, or it breaks a limit while running. Making room for a paid task never pauses or cancels a free one, and the instance pauses no member's task for another member's. [rule: airkino/streams-reuse-their-download]

The sixth decision, pools that keep free accounts from taking paid capacity, is also the cloud's and recorded there.

7. **Aborts remain for running tasks only.** The cloud aborts a task whose account runs out of monthly bytes or loses the service. The concurrent-task limit is enforced by the queue alone, and the instance keeps no check of its own. [rule: airkino/routing-is-the-instances]
8. **A task can be paused and resumed, keeping its data.** Pausing stops the transfer, keeps what was downloaded on the node, and frees the task's place. Resuming goes back through the cloud's queue, pinned to the same node because the data is there. The instance cancels a task paused longer than its pause limit, an instance setting of 30 minutes by default. The cloud bounds how long a node keeps a paused task's data and cancels it past that bound with `pause_expired`. [rule: airkino/paused-tasks-keep-data]
9. **An instance can use several hosted nodes.** The hosted downloader stays one downloader in the instance, and its `DownloaderHub` holds a session from every node the cloud joins to it. Each download records the node that claimed it, and its stream reads, pause and cancel go to that node. The cloud decides how many nodes an attachment joins. [rule: airkino/hosted-tasks-are-claimed]
10. **A new live stream pauses the same user's earlier ones.** When a user starts a live stream, that user's other running Stremio downloads are paused, never another user's. Choosing a release again finds its download by info hash and resumes it; a player retry reuses the download, whether it runs, waits in the queue, or is paused, and never starts another attempt. The stream request waits in the `DownloaderHub` for a node to claim the task, and answers `503 stream-queued` with `Retry-After` when none has in time. [rule: airkino/streams-reuse-their-download]

## Contract changes

Hosted download is not yet released, so these changes ship without a transition: an instance or node that predates them is not supported.

### Instance → cloud: hosted tasks

Every request carries a `DPoP` proof by the instance key, as in ADR 0008 Contract 4.

- `POST {service}/attachments/{attachmentId}/tasks` `{ downloadId }` submits a task. It returns `202` `{ downloadId, status, reason? }`, where `status` is `queued` or `starting` and `reason`, for a queued task, is `account-limit` or `pool-full`. Submitting a download again returns its current state.
- `POST {service}/attachments/{attachmentId}/tasks/{downloadId}/resume` queues a paused task again, pinned to the node that holds its data, and returns the same body.
- `DELETE {service}/attachments/{attachmentId}/tasks/{downloadId}` withdraws a queued task and returns `204`. A running task is canceled through its node instead.

### Cloud → node

- `task.start` `{ attachmentId, downloadId, resume }` tells the node to claim the download from the attachment's instance, and to continue it from its kept data when `resume` is true. It goes only to a node whose current channel holds the attachment, by listing it in its latest `node.hello` or joining it on that channel. How the cloud orders and places tasks is recorded in Keel's ADR 0004.

### Node → instance

- `task.claim` `{ downloadId }` asks for the task the cloud started. The instance answers `task.assign`, for a new task or a paused one alike, when the download is still routed to the hosted downloader and waiting, and `task.refused` `{ downloadId, reason }` otherwise, as when it was withdrawn or rerouted after the cloud started it. The instance records the claiming node as the download's node.
- A node refuses a `task.assign` for a cloud attachment that answers no claim of its own. Self-hosted attachments are assigned as before.

### Instance → node

- `task.pause` `{ downloadId }` stops the task and keeps its data; the node confirms with `task.paused` `{ downloadId }`. `task.cancel` ends it and deletes its data, as before.
- A paused task resumes with a fresh `task.assign`, whose upload grants are issued anew because the old ones may have expired during the pause; the node continues from the data it kept for that download. A self-hosted task is assigned again directly, a hosted one only as the answer to its claim after the cloud's resume.

### Node → cloud

- `usage.report` gains `state`, `running` or `paused`. A report with `paused` frees the task's place.
- `task.released` `{ attachmentId, downloadId, reason }` tells the cloud that a started task did not run, and frees its place. A task the instance refused (`refused`, whatever reason the instance gave) leaves the queue, or returns to paused when it was a resume. A task the node could not claim for its own reasons (`instance_unreachable`, as when the node has just reconnected; `claim_timeout`; `unknown_attachment`) goes back to the queue at its old position, so the instance never has to notice.

A task's place is also freed by its final `usage.report`, and when its node stays disconnected past the cloud's grace period. The instance learns of the latter when the node's session closes, and submits the task again.

### Attachments

`POST {service}/attachments` returns `nodes` (the node ids joined) and `nodesWanted`. While fewer nodes are joined than wanted, the instance's sync issues another join code and refreshes the attachment with it, and the cloud sends that code's `join.request` to a node not yet joined.

## Consequences

- The instance drops its local hosted-concurrency check and the five-minute retry block that came with it, and reuses a stream's download by info hash.
- The instance gains a routing order and a pause limit in its settings, a table of a downloader's node keys, the node a download runs on, task submission to the cloud, claims in the `DownloaderHub`, and the pause frame.
- The node claims hosted tasks instead of accepting them, refuses unclaimed ones, and pauses and resumes tasks without discarding their data.
- The cloud gains the task queue, `task.start`, pools with a paid reservation, multi-node attachments, and the bound on paused data.
- Starting a hosted task takes one more hop, from the cloud through the node to the instance, and needs the cloud to be reachable, as admitting it would anyway.
