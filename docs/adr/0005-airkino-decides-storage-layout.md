# ADR 0005: Airkino decides where archived files go

- Status: accepted
- Date: 2026-12-01
- Supersedes: in ADR 0002, `task.assign`'s `targetFolder` and `mediaMeta` and the upload session the agent created

## Context

The agent chose which downloaded files to archive and what each one was called. It carried its own Emby/Plex naming rules, fed by `mediaMeta`, but Airkino never sent `mediaMeta`, so every file kept its release name. Airkino then built the object key from the download ID and that name, and each storage read the key differently: S3 and OneDrive kept a folder per download ID, while Google Drive and ZPan dropped the folders and put every file in one flat folder, where two downloads with the same file name collide.

What a file is, which title it belongs to, and where the library keeps it are decisions about the catalog. Only Airkino holds the catalog. The agent holds the bytes.

## Decision

Airkino decides which files of a download are archived and the storage path of each. The agent only fetches bytes, reports what it fetched, and sends each file to the upload session Airkino opened for it.

- `task.assign` carries the download's manifest address and no `targetFolder` or `mediaMeta`. [rule: airkino/node-gets-no-layout]
- When a download finishes, the agent reports every file of it in a manifest, each with its path inside the download and its size. It applies no filter of its own. [rule: airkino/instance-decides-archive-layout]
- Airkino keeps the media files and leaves samples, extras and other kinds of files out. It lays each kept file out from the download's title (looked up on TMDB, the release title when the lookup fails), opens its upload session, and answers with the session of each file. The download completes once all of them are uploaded. Reporting the same files again returns the same sessions, so an agent that restarts resumes them. [rule: airkino/instance-decides-archive-layout]
- Object keys are `<storage prefix>/<path>`, laid out as follows. [rule: airkino/instance-decides-archive-layout]
  - film: `Movies/<Title> (<Year>) [tmdbid-<id>]/<Title> (<Year>).<ext>`
  - episode: `Series/<Title> (<Year>) [tmdbid-<id>]/Season <NN>/<Title> (<Year>) - S<NN>E<NN>.<ext>`
  - anything else: `<category folder>/<release or album folder>/<path inside the release>`
- Every storage writes a file at its object key and finds it there. Google Drive and ZPan create the missing folders. [rule: airkino/instance-decides-archive-layout]

## Consequences

- An agent built before this decision cannot archive against a server built after it, nor the reverse. The two are released together.
- Files archived under the earlier keys are not found at their keys any more. They are cleared, and downloaded again where needed.
- Naming and filtering rules change in one place, with no agent release.
- A storage mounted into Jellyfin, Plex or Emby shows a library they can scan directly. The built-in Jellyfin does not depend on it, because it reads Airkino's media index.
