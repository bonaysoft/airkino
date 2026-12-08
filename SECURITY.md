# Security policy

## Reporting a vulnerability

Report a vulnerability privately through GitHub: on this repository's **Security** tab, choose **Report a vulnerability**. Do not open a public issue or pull request for it, because every Airtrove instance is self-hosted and stays exposed until its owner upgrades.

Include what an attacker can do, the steps to reproduce it, and the commit or image tag you tested. Once a fix is released, the advisory is published with credit to you, unless you ask otherwise.

## Supported versions

Airtrove has no versioned releases yet. Fixes land on `main`, and the download node's image is rebuilt as `ghcr.io/bonaysoft/airtrove-agent:latest`, so run the latest of both.

## Scope

In scope are the Worker (API, web app, built-in Jellyfin server and Stremio addon) and the `downloader/` node. A torrent site, an indexer, a metadata provider or a storage service Airtrove connects to is out of scope; report its problems to its own maintainers.
