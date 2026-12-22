# Package 15.2 validation

From `server/`:

```powershell
cargo check --locked
cargo test --locked
```

From the project root:

```powershell
npm install
npm run build
```

Do not deploy this package to production until all checks pass and the API is exercised against the local PostgreSQL database.
