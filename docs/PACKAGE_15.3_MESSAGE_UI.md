# Package 15.3 — Message UI Integration

## Scope

Connects the existing Package 15.2 message-action API and WebSocket events to the React client while preserving the Package 14.7 workspace layout.

## Included

- React listens for `message-action-event` and updates reaction and receipt state in place.
- Existing reactions and sender-side receipts are loaded when the direct conversation history opens.
- Incoming messages are marked delivered; they are marked read immediately when the app window is visible and focused.
- Quick reactions (👍, ❤️, 😂) and reaction counters are available on each message. Clicking a reaction toggles the current user's reaction.
- Reply action is available from the message hover actions and context menu. The composer shows the reply target and sends `replyToMessageId` through the Tauri command.
- Message bubbles show a reply preview when the referenced message is present in the loaded history.
- Sender-side messages show `Отправлено`, `Доставлено`, or `Прочитано` based on server receipts.
- Tauri `MessageDto` tolerates the optional reply field, and `messages_send` forwards it to the API.

## Files changed

- `src/App.tsx`
- `src/App.css`
- `src-tauri/src/lib.rs`

## Validation

The package was statically inspected. This build environment did not have the project npm dependencies installed; `npm ci` timed out, so a frontend production build could not be completed here. Cargo is also unavailable in this environment, so the Tauri Rust crate was not compiled here. Validate locally with:

```powershell
npm run build
cd src-tauri
cargo check --locked
```

Then run the desktop app and test replies, reactions, and receipts with two accounts. Do not deploy to production until those tests pass.
