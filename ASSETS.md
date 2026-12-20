# Asset and attribution notes

The source code and documentation are provided under the [MIT License](LICENSE). The `@endless-werewolf/core` package contains no game artwork, soundtracks, game archives, web fonts or Three.js distribution. This inventory describes the separate repository and website. It does not grant rights in third-party brands, services or materials, or assert exclusive rights over generated content.

## Website assets

| Files | Origin and processing |
| --- | --- |
| `docs/art/moonrise.webp`, `trpg.webp`, `valley.webp`, `roles.webp` | Generated with Google's Nano Banana image tools for the observatory and stage. Converted to WebP; the role sheet is cropped in the viewer. |
| `docs/art/classic.webp`, `onenight.webp`, `liars-dice.webp`, `ember-market.webp`, `astrolabe.webp` | Generated with Nano Banana, cropped and processed for game covers and the 3D tabletop. |
| `docs/audio/night.mp3`, `day.mp3` | *Beneath the Star Chart* and *Dialogue at the Steeple*. Generated with Google Lyria 3.5 for this project, trimmed, level-adjusted and crossfaded into loops with FFmpeg. `docs/soundstage.js` synthesizes additional effects using Web Audio. |
| `docs/og-image.jpg`, `docs/og-zh.jpg` | English and Traditional Chinese link cards composed from `docs/art/moonrise.webp` with project copy. |
| `docs/*.js`, `docs/index.html` | Procedural figures, sets, props, animated cues and inline interface icons are drawn in code. Release screenshots and the preview montage show this viewer using the bundled archives. |
| `docs/tex-*.webp`, `welcome-bg.webp`, `hero-tabletop.webp`, `plate-*.webp`, `card-back-foil.webp`, favicon and touch icons | Existing repository artwork predating this preview. Separate original license or generation records were not established during this audit. |
| `data/games/trpg_*/scenes/`, `docs/data/games/trpg_*/scenes/` | Illustrations supplied with the bundled TRPG chronicles. The generator can vary by run. A public archive is not proof of permission to reuse an illustration independently. |

Check the applicable service terms and source permissions before redistributing media independently. For new games, keep generation and permission records. Do not assume a recorded model name identifies the creator or license of an illustration.

## External components

- The 3D page imports [Three.js r169 and its addons](https://github.com/mrdoob/three.js/tree/r169) from unpkg under the [Three.js MIT license](https://github.com/mrdoob/three.js/blob/r169/LICENSE). These imports are separate from the core.
- Google Fonts serves [Cinzel](https://fonts.google.com/specimen/Cinzel), [Cormorant Garamond](https://fonts.google.com/specimen/Cormorant+Garamond), [Inter](https://fonts.google.com/specimen/Inter), [JetBrains Mono](https://fonts.google.com/specimen/JetBrains+Mono) and [Noto Serif TC](https://fonts.google.com/noto/specimen/Noto+Serif+TC). Consult the relevant font licenses if self-hosting.
- Provider and game names identify integrations and examples. This project is independent and does not claim sponsorship by their owners. Model outputs and example games are not included in the core tarball.
