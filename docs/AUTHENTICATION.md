# Authentication

## Account provisioning

There is no public registration endpoint. Create accounts locally from the server project directory with:

```powershell
cargo run --manifest-path server/Cargo.toml --bin opencord-admin
```

The command loads `../.env`, prompts for username and display name, then prompts for the password without echoing it. Passwords must contain at least 12 characters. It refuses to create more than two accounts and the database enforces case-insensitive username uniqueness. The password is stored as an Argon2id PHC hash.

## HTTP API

### `POST /auth/login`

Request JSON:

```json
{ "username": "your-login", "password": "your-password" }
```

Success returns a bearer token, expiry timestamp (30 days), and basic user profile. The raw token is returned once; only its SHA-256 hash is stored in `sessions`. The token has 256 bits of random entropy.

### `GET /auth/me`

Requires `Authorization: Bearer <token>`. Returns the current user's basic profile. Expired and revoked sessions are rejected.

### `POST /auth/logout`

Requires the same bearer header. Revokes the current session.

## Client storage and transport

The Windows client must store the token in Windows Credential Manager (not localStorage) and send it only over HTTPS in production. Do not log authorization headers or tokens. The local development server binds to loopback by default.

## Notes

- No open sign-up route exists.
- Login errors intentionally do not reveal whether a username exists.
- Production deployment still needs TLS termination, request throttling, and operational secret management before exposing the API to the public internet.
