# Package 14.4

- Title bar is an overlay strip and no longer occupies a CSS grid row/column.
- Workspace reserves 30px at the top so content does not sit under the controls.
- Added Tauri v2 window permissions for minimize, close, and start-dragging.
- Private Connection card is forced to fill its own context-section content width.

The source has not been built in this environment. Validate with `npm run build`, then `cd src-tauri; cargo check --locked --offline`.
