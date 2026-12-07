# ADR 0015: The web player runs on Video.js

- Status: accepted
- Date: 2026-12-04

## Context

Both web players were written by hand over a bare `<video>`. The full-screen player kept its own copy of the media state: time, length, buffered ranges, volume, full screen, picture in picture, text and audio tracks, each read from the element and its events with its own guards for browsers that lack an API. The download dialog's player used the browser's native controls, which look different in every browser and do not follow Airkino's theme.

The candidates were Video.js 10, Vidstack, Media Chrome, Plyr, ArtPlayer, and hls.js on its own. Video.js 10 is built by the teams behind Video.js, Vidstack, Plyr and Media Chrome together, with a migration guide from each of the other three. Vidstack 1.x gets only security patches, until January 2028. ArtPlayer bundles its own interface, which cannot take Airkino's design. hls.js decodes HLS streams but leaves the rest of the player to the app.

## Decision

1. **Both web players use Video.js 10 (`@videojs/react`).** [rule: airkino/players-on-videojs]
2. **The full-screen player keeps Airkino's own controls over the Video.js store.** They read the media state through `usePlayer` and act through the store's actions, never on the `<video>` element. [rule: airkino/web-player-reads-the-store]
3. **The keyboard stays Airkino's**, handled for the whole window, not by Video.js `Hotkey`. [rule: airkino/player-keyboard-is-airkinos]
4. **The download dialog uses the packaged `VideoSkin`**, coloured with Airkino's brand tokens. [rule: airkino/download-dialog-uses-videoskin]

## Consequences

- Video.js 10 publishes a minor release every one to two weeks; its version is pinned in `package.json` and upgraded like any other dependency.
- The Video.js skin's stylesheet declares cascade layers of its own, so `src/main.tsx` imports `globals.css` first; otherwise Tailwind's `properties` layer outranks its utilities in WebKit.
- When Airkino serves HLS or DASH, the media component changes and the controls stay as they are.
