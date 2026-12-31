-- OpenCord 0.3.0: Git-backed guilds domain (config, roles, channels, invites, revisions, audit).

CREATE TABLE guilds (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    git_remote_url TEXT,
    git_branch TEXT NOT NULL DEFAULT 'main',
    config_path TEXT NOT NULL DEFAULT '',
    last_applied_commit TEXT,
    active_revision_id UUID,
    sync_status TEXT NOT NULL DEFAULT 'never_synced',
    sync_error TEXT,
    last_synced_at TIMESTAMPTZ,
    webhook_secret TEXT,
    role_assignment_mode TEXT NOT NULL DEFAULT 'db',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT guilds_name_len CHECK (length(btrim(name)) > 0 AND length(name) <= 100),
    CONSTRAINT guilds_sync_status_valid CHECK (sync_status IN ('never_synced','ok','error','pending_merge')),
    CONSTRAINT guilds_role_mode_valid CHECK (role_assignment_mode IN ('db','git'))
);
CREATE INDEX guilds_owner_idx ON guilds(owner_id);

CREATE TABLE guild_members (
    guild_id UUID NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    nickname TEXT,
    PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX guild_members_user_idx ON guild_members(user_id);

CREATE TABLE guild_roles (
    guild_id UUID NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#8A8D98',
    position INT NOT NULL DEFAULT 0,
    permissions BIGINT NOT NULL DEFAULT 0,
    managed_by_git BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (guild_id, key),
    CONSTRAINT guild_roles_key_len CHECK (length(key) > 0 AND length(key) <= 64)
);

CREATE TABLE guild_member_roles (
    guild_id UUID NOT NULL,
    user_id UUID NOT NULL,
    role_key TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'db',
    PRIMARY KEY (guild_id, user_id, role_key),
    FOREIGN KEY (guild_id, user_id) REFERENCES guild_members(guild_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (guild_id, role_key) REFERENCES guild_roles(guild_id, key) ON DELETE CASCADE,
    CONSTRAINT guild_member_roles_source_valid CHECK (source IN ('db','git'))
);

CREATE TABLE guild_categories (
    guild_id UUID NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    position INT NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, key),
    CONSTRAINT guild_categories_key_len CHECK (length(key) > 0 AND length(key) <= 64)
);

CREATE TABLE guild_channels (
    guild_id UUID NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'text',
    category TEXT,
    position INT NOT NULL DEFAULT 0,
    topic TEXT NOT NULL DEFAULT '',
    archived_at TIMESTAMPTZ,
    PRIMARY KEY (guild_id, key),
    CONSTRAINT guild_channels_type_valid CHECK (type IN ('text','announcement','voice')),
    CONSTRAINT guild_channels_key_len CHECK (length(key) > 0 AND length(key) <= 64)
);

CREATE TABLE guild_channel_overwrites (
    guild_id UUID NOT NULL,
    channel_key TEXT NOT NULL,
    role_key TEXT NOT NULL,
    allow BIGINT NOT NULL DEFAULT 0,
    deny BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, channel_key, role_key),
    FOREIGN KEY (guild_id, channel_key) REFERENCES guild_channels(guild_id, key) ON DELETE CASCADE,
    FOREIGN KEY (guild_id, role_key) REFERENCES guild_roles(guild_id, key) ON DELETE CASCADE
);

-- Reserved for the E2EE guild messaging phase. The API keeps sending disabled
-- until group E2EE (sender keys/MLS) is implemented.
CREATE TABLE guild_messages (
    id UUID PRIMARY KEY,
    guild_id UUID NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    channel_key TEXT NOT NULL,
    sender_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    content TEXT NOT NULL,
    reply_to_message_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    FOREIGN KEY (guild_id, channel_key) REFERENCES guild_channels(guild_id, key) ON DELETE CASCADE,
    CONSTRAINT guild_messages_content_not_blank CHECK (length(btrim(content)) > 0)
);
CREATE INDEX guild_messages_timeline_idx ON guild_messages (guild_id, channel_key, created_at DESC, id DESC);

CREATE TABLE guild_invites (
    id UUID PRIMARY KEY,
    guild_id UUID NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL UNIQUE,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ,
    max_uses INT NOT NULL DEFAULT 1,
    uses INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT guild_invites_uses_valid CHECK (max_uses > 0 AND uses >= 0 AND uses <= max_uses)
);

CREATE TABLE guild_config_revisions (
    id UUID PRIMARY KEY,
    guild_id UUID NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    commit_sha TEXT,
    snapshot JSONB NOT NULL,
    source TEXT NOT NULL DEFAULT 'sync',
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    applied_by UUID,
    CONSTRAINT guild_config_revisions_source_valid CHECK (source IN ('sync','manual','rollback','fork'))
);
CREATE INDEX guild_config_revisions_guild_idx ON guild_config_revisions (guild_id, applied_at DESC);

ALTER TABLE guilds
    ADD CONSTRAINT guilds_active_revision_fk FOREIGN KEY (active_revision_id)
    REFERENCES guild_config_revisions(id) ON DELETE SET NULL;

CREATE TABLE guild_audit_events (
    id UUID PRIMARY KEY,
    guild_id UUID NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    actor_id UUID,
    action TEXT NOT NULL,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX guild_audit_events_guild_idx ON guild_audit_events (guild_id, created_at DESC);

CREATE TABLE guild_webhook_deliveries (
    delivery_id TEXT PRIMARY KEY,
    guild_id UUID NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Self-host: registration mode + first administrator + registration invites.
ALTER TABLE users ADD COLUMN is_admin BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE server_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE registration_invites (
    id UUID PRIMARY KEY,
    code_hash TEXT NOT NULL UNIQUE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ,
    max_uses INT NOT NULL DEFAULT 1,
    uses INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT registration_invites_uses_valid CHECK (max_uses > 0 AND uses >= 0 AND uses <= max_uses)
);

