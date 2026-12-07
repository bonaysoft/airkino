# ADR 0007: Download nodes dial out, prove their own key, and upload straight to storage

- Status: accepted
- Date: 2026-12-01

## Context

Workers cannot run long BitTorrent downloads or proxy multi-gigabyte files, so downloads run on a separate node. Operators often run that node behind a home NAT, where opening a port is unwelcome. The node authenticated with a bearer token one instance issued for one downloader: it tied a process to a single instance and was a shared secret that anyone who read the container's environment could replay. One node binary has to serve a node a member runs, a node a hosting service runs, and one household's several instances.

## Decision

1. **A node opens no inbound port.** It dials out over WebSocket to an instance's `DownloaderHub`, whether it is self-hosted or run by a hosting service. [rule: airkino/node-dials-out]
2. **A node is identified by its own Ed25519 key** and joins an instance with a one-time join code that binds the key to one downloader. Every request in which a node proves its key carries a DPoP proof, and the instance stores the node's public key and the code's hash, never a secret it issued. [rule: airkino/nodes-prove-their-own-key]
3. **Storage credentials stay on the instance.** A node uploads each file straight to the storage through presigned URLs, authorized by a task-scoped upload token, and is never given a storage credential. [rule: airkino/storage-credentials-stay-on-instance]

## Consequences

- Nothing secret is issued to a node or stored for it, so a leaked environment no longer grants a session.
- One node process can serve several instances, one downloader each, and a hosting service runs the same image as everyone else.
- A node that loses its state directory has to be joined again.
- File bytes never cross the Worker on the way to storage.
