---
name: Airkino
description: A private cinema in the cloud — a light, quiet app shell that dims to a dark screening room whenever the film takes the stage.
colors:
  projector-violet: "#8b5cf6"
  projector-violet-deep: "#6d3fd1"
  on-violet: "#ffffff"
  house-lights-down: "#21162f"
  screen-dark: "#130d1f"
  poster-shade: "#120c1d"
  lavender-mist: "#f3f0f7"
  card-white: "#ffffff"
  ink: "#191420"
  ink-muted: "#685b78"
  violet-tint: "#f0e9ff"
  mist-muted: "#ede7f6"
  hairline: "#ded6ea"
  input-line: "#d8cfe6"
  saved-pink: "#f06595"
  watched-mint: "#77d6a8"
  destructive: "oklch(0.577 0.245 27.325)"
typography:
  display:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 600
    lineHeight: 1
  headline:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.2
  title:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  body-lead:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.75
  label:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  stage: "28px"
  stage-wide: "34px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.projector-violet}"
    textColor: "{colors.on-violet}"
    rounded: "{rounded.lg}"
    height: "32px"
    padding: "0 10px"
  button-secondary:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    height: "32px"
    padding: "0 10px"
  button-ghost:
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    height: "32px"
    padding: "0 10px"
  input:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    height: "32px"
  search-trigger:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.full}"
  badge:
    backgroundColor: "{colors.projector-violet}"
    textColor: "{colors.on-violet}"
    rounded: "{rounded.full}"
    height: "20px"
    padding: "2px 8px"
  card:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "16px"
  poster:
    backgroundColor: "{colors.card-white}"
    rounded: "{rounded.xl}"
  sidebar:
    backgroundColor: "{colors.house-lights-down}"
    textColor: "{colors.on-violet}"
  stage-hero:
    backgroundColor: "{colors.screen-dark}"
    textColor: "{colors.on-violet}"
    rounded: "{rounded.stage-wide}"
---

# Design System: Airkino

## Overview

**Creative North Star: "The Cloud Projector"**

Airkino is a projector with no projection room: the films live in the user's cloud drive, and the interface is the light that throws them onto the screen. The system works in two states.

- **The app shell is lit and airy:** lavender mist ground, white cards, quiet controls. It is where people browse, request and configure.
- **The screening moments are dark:** detail heroes, season heroes, the player. When a film takes the stage, the house lights go down to a deep violet-black and the artwork carries the light.

Projector violet is the beam. It marks the one thing to do next, the current place, and focus, and nothing else. Posters are the content and the colour. Controls stay small and precise so they never compete with key art. Depth belongs to the films. Posters and stages float on soft violet-tinted shadows, while forms, settings and admin cards lie flat on a hairline ring.

**Key Characteristics:**
- A light shell with dark screening-room stages.
- The poster wall is the primary texture of member surfaces.
- One accent, projector violet, used sparingly.
- Depth only under content, never under chrome.
- A single variable sans (Geist) at every level.

## Colors

A violet-tinted neutral ladder, one violet accent, and a dark violet-black for screening moments.

### Primary
- **Projector Violet** (`projector-violet`): primary actions, the active state, focus rings, links and scrollbar hover. It is the beam, so it is used on one thing at a time.
- **Projector Violet Deep** (`projector-violet-deep`): accent foreground on violet-tint surfaces, such as a selected menu item's text.

### Neutral
- **House-Lights-Down** (`house-lights-down`): the sidebar and the dark-mode background. It is the darkened auditorium framing every page.
- **Screen Dark** (`screen-dark`): the stage behind detail heroes and screening surfaces.
- **Poster Shade** (`poster-shade`): the bottom-up gradient over posters that keeps overlaid titles legible.
- **Lavender Mist** (`lavender-mist`): the app shell background.
- **Card White** (`card-white`): cards, popovers, secondary buttons and the search trigger.
- **Ink** (`ink`): headings and body text on light surfaces.
- **Ink Muted** (`ink-muted`): subtitles, metadata and helper text.
- **Violet Tint / Mist Muted** (`violet-tint`, `mist-muted`): hover and selected fills, skeletons and quiet panels.
- **Hairline / Input Line** (`hairline`, `input-line`): borders, dividers and field strokes.

### Semantic
- **Saved Pink** (`saved-pink`): only for the "saved to my library" heart.
- **Watched Mint** (`watched-mint`): only for the "watched" mark.
- **Destructive** (`destructive`): delete and error states, always shown as a 10% tint fill with destructive text, never as a solid red slab.

### Named Rules
**The One Beam Rule.** Projector violet appears on at most one primary action per view, plus active navigation and focus. If two things glow violet, one of them is wrong.

**The House-Lights Rule.** A dark surface (`screen-dark`, `house-lights-down`) means "the film is on stage" or "this is the frame around the auditorium". Never use it as decoration on an admin or settings page.

## Typography

**Display Font:** Geist Variable (with sans-serif fallback)
**Body Font:** Geist Variable

**Character:** a single neutral, slightly technical sans. It stays out of the way of poster typography, which supplies all the expressive lettering the screen needs.

### Hierarchy
- **Display** (600, 2.25rem → 3.75rem across breakpoints, 1): the film title inside a stage hero only.
- **Headline** (600, 1.25rem → 1.5rem, 1): the page title in the top bar, with a muted 14px subtitle below.
- **Title** (600, 1.25rem, 1.3): section titles such as "Trending" or "Cast", each followed by a muted one-line subtitle.
- **Body Lead** (400, 1rem → 1.125rem, 1.75): the synopsis on a stage hero, white at 78% on dark.
- **Body** (400, 0.875rem, 1.5): the default UI text.
- **Label** (500, 0.75rem): badges, genre pills, metadata cells and keyboard hints.

### Named Rules
**The Poster Speaks Rule.** Never set decorative or condensed display type over key art. The poster already has its own lettering. Overlaid titles use the plain sans in white, semibold.

## Layout

The layout is a fixed dark sidebar on the left, with a lavender content column holding a sticky top bar (page title and subtitle on the left, a pill search trigger on the right). On mobile the sidebar collapses into a mobile header.

The content column uses 16px gutters on mobile and 32px on desktop. Section rhythm is a title plus subtitle, then content, with roughly 48–64px between sections.

- **Rails:** posters run in horizontal scroll rails that bleed to the column edge. Poster widths step 150px → 190px (sm) → 210px (md) → 230px (2xl). The scrollbar stays invisible until hover.
- **Grids:** full listings use a poster grid starting at 2 columns, with 12–16px column gaps and 24–28px row gaps.
- **Stages:** a detail page opens with a full-width stage hero holding the poster on the left and the title, metadata, synopsis and facts on the right. It stacks on mobile.
- **Admin and settings pages** use single-column card stacks at a comfortable reading width.

## Elevation & Depth

Content floats and the interface lies flat. Shadows are reserved for the film: posters, cast portraits and stage heroes, and they are tinted toward violet, never neutral grey. Cards, inputs, menus and admin panels separate from the ground by a 1px ink ring at 10% opacity and by tonal steps (lavender → white), not by shadow. Overlays (dialogs, popovers, dropdowns) use the library's standard soft shadow.

### Shadow Vocabulary
- **Poster rest** (`0 18px 38px rgba(33,22,47,0.18)`): every poster at rest.
- **Poster lift** (`0 28px 58px rgba(124,58,237,0.18)`): poster hover, paired with a 4px rise and a 4% image zoom.
- **Stage** (`0 30px 90px rgba(33,22,47,0.28)`): stage heroes.
- **Icon on art** (`drop-shadow 0 2px 6px rgba(0,0,0,0.55)`): white icons sitting directly on posters.

### Named Rules
**The Content-Floats Rule.** If it is not a film, a face or a stage, it does not cast a shadow.

## Shapes

Corners scale with the importance of the object.

- Controls use a gentle curve (10px).
- Cards and posters use a softer one (14px).
- Stage heroes use deep, cinematic corners (28px on mobile, 34px from sm up), like a screen in a dark room.
- Pills (full radius) are reserved for the search trigger, badges, genre chips and "View all" links.
- Posters always keep a 2:3 aspect ratio. Portraits crop to the face.

## Components

### Buttons
Quiet and precise: small, compact, never loud.
- **Shape:** gently curved (10px), 32px tall by default, 28px small, 36px large.
- **Primary:** projector violet fill with white text. Hover goes to 80% opacity. Press nudges down 1px.
- **Secondary:** a white fill on lavender, for "View all" (as a pill) and secondary actions.
- **Ghost / Outline:** the hover fill is mist-muted. Used in toolbars and on dense rows.
- **Focus:** a 3px violet ring at 50% opacity.
- **On stage:** icon buttons over dark art are white glyphs. The single primary action on a stage (release search) is a violet square icon button.

### Chips / Badges
- **Style:** pills 20px tall with label type. On posters and stages they are translucent dark pills with white text (a genre and the year).
- **State:** the secondary variant (a white fill) is used for counts in section headers.

### Cards / Containers
- **Corner Style:** 14px.
- **Background:** card white on lavender mist.
- **Shadow Strategy:** none. A 1px ink ring at 10% opacity (see Elevation).
- **Internal Padding:** 16px (12px for the small size).

### Inputs / Fields
- **Style:** 32px tall, white, an input-line stroke, 10px radius.
- **Focus:** the stroke turns violet and gains a 3px violet ring at 50% opacity.
- **Error:** a destructive stroke and a 20% destructive ring.

### Navigation
- **Sidebar:** house-lights-down, with white 14px items carrying 16px icons. Hover and active states are a white 10% fill, and the active item is also medium weight. An "Admin" group sits under a hairline divider with an uppercase label. The user panel is pinned to the bottom.
- **Search trigger:** a white pill in the top bar with a muted placeholder and a keyboard hint on desktop. It opens a command palette.

### Poster Card (signature)
The unit of the whole product.
- A 2:3 image with a 14px radius, a hairline ring, and the poster-rest shadow.
- A poster-shade gradient rises from the bottom.
- Genre and year pills plus the white title sit inside the art, bottom-left.
- The status heart sits top-right. On desktop it appears on hover; once saved or watched it is always visible.
- Below the art: the original title (muted, truncated) and a star rating in amber.

### Stage Hero (signature)
The moment the house lights go down.
- A screen-dark section with 28–34px corners and the stage shadow.
- The backdrop art bleeds in at low opacity.
- Contents: a poster with a play affordance, a type badge, the display title, a metadata line separated by slashes, the synopsis in body lead, and a translucent facts strip (Director · Runtime · Language · Rating) with hairline dividers.

## Do's and Don'ts

### Do:
- **Do** let posters and stage art supply the colour. Keep the chrome lavender, white and ink.
- **Do** go dark only for screening moments: detail heroes, the player, and the sidebar frame.
- **Do** keep projector violet to one primary action per view, plus active state and focus.
- **Do** put shadows only under posters, portraits and stages, and tint them toward violet (`rgba(33,22,47,…)` or `rgba(124,58,237,…)`).
- **Do** keep posters at 2:3 and keep text on art legible with the poster-shade gradient.

### Don't:
- **Don't** add a second accent colour. Saved pink, watched mint, and amber stars are status marks, not accents.
- **Don't** put shadows or glows on cards, inputs, settings panels or buttons.
- **Don't** use stage-sized radii (28–34px) on ordinary cards, or pills on ordinary buttons.
- **Don't** set expressive display type over poster art.
- **Don't** let download or storage machinery dominate member surfaces. Progress shows up only where it affects watching.
