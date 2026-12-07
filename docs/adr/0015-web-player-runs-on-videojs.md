# ADR 0015: The web player runs on Video.js

- Status: accepted
- Date: 2026-12-04

## Context

Both web players were written by hand over a bare `<video>`. The full-screen player (`src/components/player/web-player.tsx`) kept its own copy of the media state: time, length, buffered ranges, volume, full screen, picture in picture, text and audio tracks, and when the controls hide. Every one of these was read from the element and its events, with its own guards for browsers that lack an API. The download dialog's player used the browser's native controls, which look different in every browser and do not follow Airkino's theme.

The owner asked for an established player library instead.

The candidates were Video.js 10, Vidstack, Media Chrome, Plyr, ArtPlayer, and hls.js on its own. Video.js 10 was released in October 2026, and the teams behind Video.js, Vidstack, Plyr, and Media Chrome now build it together at Mux. Its documentation has a migration guide from each of the other three. Vidstack 1.x gets only security patches, and only until January 2028. ArtPlayer bundles its own interface, which cannot take Airkino's design. hls.js decodes HLS streams but leaves the rest of the player to the app.

## Decision

1. **Both web players use Video.js 10 (`@videojs/react`).** A store created by `createPlayer` with `videoFeatures` holds the media state and provides the actions. Airkino code no longer reads that state from the `<video>` element. [rule: airkino/players-on-videojs] [rule: airkino/web-player-on-videojs-store]
2. **The full-screen player keeps Airkino's own controls.** They read state with `usePlayer` and act through the store's actions. The `Container` is the full-screen target and tracks pointer activity for hiding the controls. The scrub bar, the frame preview, the intro and credits markers, the amber buffered stretches, the tracks panel, and the subtitle lines drawn above the control bar stay Airkino's. Video.js renders nothing visible in this player. [rule: airkino/web-player-on-videojs-store]
3. **The keyboard stays Airkino's.** The keys are a scenario (`playback/keyboard`) and are handled for the whole window, so the player does not use Video.js `Hotkey`. [rule: airkino/player-keyboard-is-airkinos]
4. **The download dialog uses the packaged `VideoSkin`**, coloured with Airkino's brand tokens through the skin's `--media-*` properties. [rule: airkino/web-player-on-videojs-store]
5. **Video.js's labels follow the app's language.** Both players sit in its `I18nProvider` with the language set in i18next. [rule: airkino/web-player-on-videojs-store]
6. **Pointer gestures are Video.js `Gesture`s**, and a double-tap seek is marked by its `SeekIndicator`. What each gesture does is in `spec/features/playback.feature`. [rule: airkino/web-player-on-videojs-store]
7. **Sources stay progressive files.** Airkino serves no HLS or DASH today. When it does, the media component changes, for example to `HlsVideo`, and the controls stay as they are. [rule: airkino/web-player-on-videojs-store]

## Consequences

- Text and audio tracks come from `textTrackList` and `audioTrackList`, and subtitles are switched with `selectSubtitlesTrack`. The chosen track is `showing`, and the browser's own drawing of its cues is hidden with `::cue` (and WebKit's cue backdrop), so the player can draw the lines above its controls. In picture in picture and the phone's own full screen, where the page is not on screen, the browser draws them.
- Video.js 10 publishes a minor release every one to two weeks. Its version is pinned in `package.json` and upgraded like any other dependency.
- The jsdom stand-in for the media element in `src/routes/watch.test.tsx` now behaves as browsers do: track lists fire events, a seek ends with `seeked`, and `error` and `buffered` exist. The store applies some updates after the event that caused them, so a few assertions in that file wait for the change to appear.
- The Video.js skin's stylesheet declares cascade layers of its own. Tailwind must declare its layer order first, so `src/main.tsx` imports `globals.css` before anything else (`src/main.test.ts` holds it there). Otherwise Tailwind's `properties` layer outranks its utilities, and in WebKit every `translate`, `scale` and `rotate` utility does nothing.
