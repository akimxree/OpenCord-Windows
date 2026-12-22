# Design System

## Direction
A quiet, premium workspace combining Linear's compact hierarchy with Apple's restrained materials and typography. Dark graphite surfaces, cool blue interaction accents, subtle borders, generous breathing room in conversation content, and short purposeful motion. Avoid copying either product's branding or exact layouts.

## Tokens
- Canvas `#101216`; sidebar `#15181E`; elevated surface `#1B1F27`; hover `#242A34`.
- Primary text `#F2F4F8`; secondary `#A3AAB7`; muted `#737C8A`.
- Accent blue `#78AFFF`; accent hover `#9AC2FF`; focus ring `#91B9FF` at visible contrast.
- Success/online `#58C995`; warning/DND `#F0B66A`; destructive `#F07178`.
- Border `rgba(226,234,248,.09)`; divider `rgba(226,234,248,.07)`.
- Spacing base 4 px: `4, 8, 12, 16, 24, 32, 48`. Radius: 8 px controls, 12 px cards, 18 px large surfaces, pill for status.

## Type and motion
Use the native system sans stack (`Segoe UI Variable`, `Segoe UI`, system sans-serif) for Windows clarity. Body 14–15 px, secondary labels 12 px, page title 20–24 px, hero 30–36 px. Use weight and spacing before decorative effects. Animate hover/focus and panel transitions in 120–220 ms with ease-out; respect `prefers-reduced-motion` and avoid motion that delays interaction.

## Components
- **App shell:** narrow icon rail, conversation sidebar, flexible main pane; distinct active navigation and keyboard focus.
- **Conversation row:** avatar, name, last-message preview, time/unread indicator; whole row has a clear hit target and selected state.
- **Avatar/status:** initials or user image with accessible name; status is indicated by shape/color and text, not color alone.
- **Header:** identity and presence on left; call and details actions on right with tooltips and accessible labels.
- **Message/composer:** readable line length, restrained bubbles or aligned content, visible send state, attachment affordance, disabled/loading/error feedback.
- **Buttons/fields:** primary accent action, quiet secondary action, clear destructive variant; 40 px minimum control height, visible focus, labels independent of placeholders.
- **Panels/cards:** surface elevation through subtle color and border, not heavy shadows. Empty, loading, offline, and error states should explain the next useful action.

## Layout and accessibility
Keep sidebar widths stable on desktop and let the conversation pane absorb resizing. At narrow widths collapse navigation intentionally rather than squeeze text. Maintain WCAG AA contrast where applicable, keyboard navigation, semantic landmarks, reduced-motion support, and Windows scaling compatibility. Never use sample data in a way that implies a real server connection.
