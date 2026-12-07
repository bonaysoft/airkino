# ADR 0005: Airkino decides where archived files go

- Status: accepted
- Date: 2026-12-01

## Context

The node chose which downloaded files to archive and what each one was called, from naming rules of its own. Each storage then read the resulting key differently: some kept a folder per download, others put every file in one flat folder, where two downloads with the same file name collided.

What a file is, which title it belongs to, and where the library keeps it are decisions about the catalog. Only Airkino holds the catalog. The node holds the bytes.

## Decision

1. **Airkino decides which files of a download are archived and the object key of each**, from the download's title. The node only fetches bytes, reports every file it fetched with its path and size, applying no filter of its own, and sends each file to the upload session Airkino opened for it. Every storage writes a file at its object key. [rule: airkino/instance-decides-archive-layout]

## Consequences

- Naming and filtering rules change in one place, with no node release.
- A node and a server on either side of this change cannot archive against each other, so the two are released together.
- A storage mounted into Jellyfin, Plex or Emby shows a library they can scan directly.
