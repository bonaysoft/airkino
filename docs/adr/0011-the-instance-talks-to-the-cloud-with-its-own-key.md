# ADR 0011: The instance talks to the cloud with its own key

- Status: accepted
- Date: 2026-12-02

## Context

Pro and hosted download are bought from the cloud, a service run separately from Airkino. Every instance talks to the same cloud. Configuring its address per deployment let an instance run with no cloud at all, which then had no Pro and no hosted download and kept a "not set up" state in the API and the admin pages. A second credential between the instance and the cloud, such as an exchanged service token, would be one more secret to store, rotate and leak.

## Decision

1. **The instance's own key is its only credential with the cloud.** The instance registers its key at its first sync, and every call it makes to the cloud carries a DPoP proof by that key and no `Authorization` header. [rule: airkino/cloud-calls-carry-instance-proof]
2. **The cloud's origin is built into the code.** A deployment configures nothing to reach it; only tests and the e2e stack stand a double in. [rule: airkino/cloud-origin-is-built-in] [rule: airkino/outside-origins-are-not-configured]
3. **The instance takes what the cloud grants only from its sync.** Its account, license and services arrive with the sync; hosted download is provisioned while the services list it and ended when they no longer do, and a refused attachment is kept as a state of the registration rather than failing the sync. [rule: airkino/hosted-download-follows-the-sync]

## Consequences

- An instance holds one credential for everything it buys: its own key.
- Moving the cloud to another address is a code change and a release.
- A local development instance registers with the production cloud.
