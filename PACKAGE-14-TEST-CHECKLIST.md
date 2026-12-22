# Package 14 test checklist

1. Run `npm run build` from the OpenCord project root.
2. Run `cargo check --locked` and `cargo test --locked` from `server/`.
3. Run `npm run tauri dev` and verify the app opens at 1180x760 with no native title bar.
4. Verify the window cannot be resized below 1180x760; verify maximize/restore, minimize, and close controls.
5. Right-click an empty area: no browser context menu should appear. Left-click behavior should remain unchanged.
6. Right-click your own text message: Edit and Delete actions should appear. Right-click another user's message: no action menu should appear.
7. Edit a message and verify the edited label appears on both accounts without reconnecting.
8. Delete a message and verify the deleted placeholder appears on both accounts. Verify it stays absent from history after reopening the conversation.
9. Verify the Private connection card is aligned and popovers/panels animate smoothly.
10. Test calls, notifications, presence, attachments, scrolling, and the original settings UI for regressions.

Do not deploy the backend until local Cargo checks pass. Before production deployment, take and validate a fresh PostgreSQL backup.
