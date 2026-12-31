# Midnight UI system / 0.6.0

The Windows desktop client, Android client, project websites and repository imagery share the same visual identity. Use the existing components and layout constraints; visual styling should not alter messaging, media, encryption or permissions.

## Palette

| Role | Color | Usage |
| --- | --- | --- |
| Canvas | `#080A0F` | Background and control wells |
| Surface | `#11151D` | Navigation, shells, modal base |
| Raised | `#171D29` | Cards and incoming messages |
| Border | `#293447` | Subtle panel and control separation |
| Accent | `#82A7FF` | Focus, active icons and selected controls |
| Accent hover | `#A1BDFF` | Focus/hover and links |
| Own message | `#263B63` | Outgoing messages, aligned right |
| Text | `#F3F5FA` | Primary readable content |
| Secondary | `#B6C0D0` | Supporting labels |
| Muted | `#8794A8` | Non-primary status and hint text |
| Primary action | `#F0F3F9` | On a dark foreground, not for disabled controls |

Green, amber and red indicate connection/availability, caution and destructive actions, not decoration. Preserve the outlined glyph states for presence. Do not express a state only with color. Respect contrast, especially muted text and disabled states. The authoritative tokens live in `src/styles/tokens.css`; old aliases exist to ease migration, not as separate themes.

## Structure and motion

- Use Golos Text and the existing 4/8/12/16/24/32 spacing steps. Keep form controls legible, with 44 px mobile targets and visible focus.
- Desktop uses rounded separate panels and a compact rail; mobile retains one full-width surface and fixed chat/composer anchors. Never position an overlay outside the safe area or behind the keyboard.
- Primary actions are white with dark text, secondary actions are quiet dark surfaces, active selection uses blue. Keep paired controls equal in size. Align metadata and outgoing bubbles to their own content.
- The login wordmark, orbit and blue light are decorative static layers; background art is noninteractive. Do not apply perpetual decorative animation or dynamic live backdrop filtering on Android. Prefer transforms and opacity for short transitions. Follow `prefers-reduced-motion` and preserve keyboard focus when a sheet opens or closes.
- For a touch gesture, keep drag progress separate from the committed state, restore on cancellation, and leave keyboard/button alternatives. Preserve scroll anchors across navigation and media transitions. The [Open UI interaction guide](https://github.com/21ar/open-ui/blob/main/AI.md) is a reference for these principles; no third-party implementation or app recordings have been incorporated.

## Assets and validation

- The canonical mark is `public/opencord-mark.svg`; `npm run icons` regenerates sizes for Windows ICO, Tauri and Android adaptive/legacy launch icons. Use a local Chromium executable via `OPENCORD_CHROMIUM_PATH` if required. ICO has transparent rounded corners; never flatten it to an opaque square.
- `docs/screenshots` contains real interface captures using synthetic fixtures, not mockups or personal messages. Keep the 1280 × 640 repository hero under 1 MB for GitHub social previews and add meaningful alt text.
- Run `npm run typecheck`, `npm run build`, `npm run test:ui:060`, and the legacy and current functional suites. Verify narrow desktop, 320/360/390/412 dp Android and landscape, safe area/keyboard, long Russian/English labels, call chat and device menus. Check fast repeated navigation, focus, reduced motion and resource release. Test native builds before shipping; browser fixtures are not a physical-device performance measurement.
