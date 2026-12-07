# ADR 0014: The instance routes downloads; the cloud decides when a hosted task starts

- Status: accepted
- Date: 2026-12-03

## Context

The instance sent a hosted task straight to its node, which started at once, and a limit on concurrent hosted tasks could only be enforced afterwards, by aborting tasks that had already downloaded part of their bytes. The limit is the account's, and an account spans several instances, so an instance cannot count it. A player that saw its stream aborted retried, and each retry started another download. The instance also held one hosted downloader bound to one node key, so it could not grow past one hosted node.

## Decision

1. **The instance routes each download to one of its downloaders; the cloud decides when a hosted task starts.** A download names its downloader or goes to the first online one in the order the administrator sets. A hosted task waits until the cloud starts it, and the instance keeps no count of hosted capacity. [rule: airkino/routing-is-the-instances]
2. **A hosted node runs a task only by claiming it from the instance**, which answers with the task or a refusal and records the claiming node on the download. The download's stream reads, pause and cancel go to that node, so one hosted downloader can use several nodes. [rule: airkino/downloads-stay-on-their-claiming-node]
3. **Pausing a task keeps its data on its node**, and resuming continues from it. The instance cancels a task paused longer than its pause limit, an instance setting. [rule: airkino/paused-tasks-keep-data]
4. **A live stream reuses its download.** A player's retry finds the download by its info hash, whether it runs, waits or is paused, and never starts another; a new stream pauses only the same member's earlier streams. [rule: airkino/streams-reuse-their-download]

## Consequences

- A hosted task that cannot run yet waits instead of downloading and being aborted.
- Starting a hosted task takes one more hop, through the node to the instance, and needs the cloud to be reachable.
- The instance gains a routing order and a pause limit in its settings, and the node a download runs on.
