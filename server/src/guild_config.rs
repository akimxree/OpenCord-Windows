//! "Servers as code": YAML schema for Git-backed guilds, validation and the
//! permission bitmask model. YAML is data only: no templates, anchors, tags or
//! includes are accepted.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_CONFIG_FILE_BYTES: usize = 256 * 1024;
pub const MAX_ROLES: usize = 100;
pub const MAX_CHANNELS: usize = 200;
pub const MAX_CATEGORIES: usize = 50;
pub const MAX_OVERWRITES_PER_CHANNEL: usize = 50;
pub const MAX_MEMBERS_ENTRIES: usize = 5000;
pub const EVERYONE_KEY: &str = "everyone";

/// Permission name -> bit. The order is a public contract (DB stores a BIGINT).
pub const PERMISSIONS: &[(&str, u64)] = &[
    ("view_channel", 1 << 0),
    ("send_messages", 1 << 1),
    ("attach_files", 1 << 2),
    ("add_reactions", 1 << 3),
    ("manage_messages", 1 << 4),
    ("manage_channels", 1 << 5),
    ("manage_roles", 1 << 6),
    ("manage_guild", 1 << 7),
    ("create_invites", 1 << 8),
    ("mention_everyone", 1 << 9),
    ("connect_voice", 1 << 10),
    ("speak", 1 << 11),
    ("video", 1 << 12),
];

pub const ALL_PERMISSIONS: u64 = (1 << PERMISSIONS.len()) - 1;
/// Implicit @everyone permissions for a guild that does not define the role.
pub const DEFAULT_EVERYONE_PERMISSIONS: u64 =
    (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3);

pub fn permission_bit(name: &str) -> Option<u64> {
    PERMISSIONS.iter().find(|(n, _)| *n == name).map(|(_, bit)| *bit)
}

pub fn permission_names(mask: u64) -> Vec<&'static str> {
    PERMISSIONS
        .iter()
        .filter(|(_, bit)| mask & *bit != 0)
        .map(|(name, _)| *name)
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConfigIssue {
    pub file: String,
    pub path: String,
    pub message: String,
}

impl ConfigIssue {
    pub fn new(file: &str, path: impl Into<String>, message: impl Into<String>) -> Self {
        Self { file: file.to_string(), path: path.into(), message: message.into() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct GuildMeta {
    pub name: String,
    pub description: String,
    #[serde(default)]
    pub icon: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoleOut {
    pub key: String,
    pub name: String,
    pub color: String,
    pub position: i32,
    pub permissions: u64,
    #[serde(default)]
    pub managed_by_git: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CategoryOut {
    pub key: String,
    pub name: String,
    pub position: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OverrideOut {
    pub role: String,
    pub allow: u64,
    pub deny: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChannelOut {
    pub key: String,
    pub name: String,
    #[serde(rename = "type")]
    pub channel_type: String,
    #[serde(default)]
    pub category: Option<String>,
    pub position: i32,
    #[serde(default)]
    pub topic: String,
    /// voice channels are reserved: configuration is accepted but the channel
    /// is not exposed as a working media channel.
    #[serde(default)]
    pub available: bool,
    #[serde(default)]
    pub overrides: Vec<OverrideOut>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemberOut {
    pub user_id: String,
    #[serde(default)]
    pub roles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct GuildSnapshot {
    pub guild: GuildMeta,
    #[serde(default)]
    pub categories: Vec<CategoryOut>,
    #[serde(default)]
    pub roles: Vec<RoleOut>,
    #[serde(default)]
    pub channels: Vec<ChannelOut>,
    #[serde(default)]
    pub members: Vec<MemberOut>,
    #[serde(default)]
    pub members_managed: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ConfigFiles {
    pub guild_yaml: String,
    pub roles_yaml: Option<String>,
    pub channels_yaml: Option<String>,
    pub members_yaml: Option<String>,
}

// ---- raw YAML shapes (deny unknown fields everywhere) ---------------------

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct GuildFile {
    version: u32,
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    icon: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RolesFile {
    version: u32,
    #[serde(default)]
    roles: Vec<RoleDef>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RoleDef {
    key: String,
    name: String,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    position: i32,
    #[serde(default)]
    permissions: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ChannelsFile {
    version: u32,
    #[serde(default)]
    categories: Vec<CategoryDef>,
    #[serde(default)]
    channels: Vec<ChannelDef>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct CategoryDef {
    key: String,
    name: String,
    #[serde(default)]
    position: i32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ChannelDef {
    key: String,
    name: String,
    #[serde(rename = "type")]
    channel_type: String,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    position: i32,
    #[serde(default)]
    topic: String,
    #[serde(default)]
    permission_overrides: Vec<OverrideDef>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct OverrideDef {
    role: String,
    #[serde(default)]
    allow: Vec<String>,
    #[serde(default)]
    deny: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct MembersFile {
    version: u32,
    #[serde(default)]
    members: Vec<MemberDef>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct MemberDef {
    user_id: String,
    #[serde(default)]
    roles: Vec<String>,
}

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key != EVERYONE_KEY
        && key.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-')
}

fn valid_color(color: &str) -> bool {
    color.len() == 7
        && color.starts_with('#')
        && color[1..].chars().all(|c| c.is_ascii_hexdigit())
}

/// Reject YAML features that could turn data into code or blow up memory:
/// anchors/aliases, explicit tags and multi-document streams.
pub fn yaml_has_unsafe_construct(text: &str) -> bool {
    let mut docs = 0usize;
    for line in text.lines() {
        let t = line.trim();
        if t == "---" {
            docs += 1;
            if docs > 1 {
                return true;
            }
            continue;
        }
        if t.starts_with('&') || t.starts_with('*') || t.starts_with('!') {
            return true;
        }
        if t.contains(": &") || t.contains(": *") || t.contains(": !") || t.contains("!!") {
            return true;
        }
    }
    false
}

fn parse_permission_list(file: &str, path: &str, list: &[String], issues: &mut Vec<ConfigIssue>) -> u64 {
    let mut mask = 0u64;
    let mut seen = BTreeSet::new();
    for name in list {
        match permission_bit(name) {
            Some(bit) => {
                if !seen.insert(name.clone()) {
                    issues.push(ConfigIssue::new(file, path, format!("duplicate permission: {name}")));
                }
                mask |= bit;
            }
            None => issues.push(ConfigIssue::new(file, path, format!("unknown permission: {name}"))),
        }
    }
    mask
}

/// Parse and validate guild.yaml / roles.yaml / channels.yaml / members.yaml.
/// Returns a snapshot ready to be stored and applied, or a list of
/// "file + path + reason" issues.
pub fn parse_and_validate(files: &ConfigFiles) -> Result<GuildSnapshot, Vec<ConfigIssue>> {
    let mut issues: Vec<ConfigIssue> = Vec::new();
    for (name, content) in [
        ("guild.yaml", Some(&files.guild_yaml)),
        ("roles.yaml", files.roles_yaml.as_ref()),
        ("channels.yaml", files.channels_yaml.as_ref()),
        ("members.yaml", files.members_yaml.as_ref()),
    ] {
        if let Some(content) = content {
            if content.len() > MAX_CONFIG_FILE_BYTES {
                issues.push(ConfigIssue::new(name, "", format!("file is larger than {MAX_CONFIG_FILE_BYTES} bytes")));
            } else if yaml_has_unsafe_construct(content) {
                issues.push(ConfigIssue::new(name, "", "anchors, aliases, tags and multi-document streams are not allowed"));
            }
        }
    }
    if !issues.is_empty() {
        return Err(issues);
    }

    let guild: GuildFile = match serde_yaml::from_str(&files.guild_yaml) {
        Ok(v) => v,
        Err(e) => return Err(vec![ConfigIssue::new("guild.yaml", "", format!("invalid YAML: {e}"))]),
    };
    if guild.version != 1 {
        issues.push(ConfigIssue::new("guild.yaml", "version", "only version 1 is supported"));
    }
    let name = guild.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 100 {
        issues.push(ConfigIssue::new("guild.yaml", "name", "name must be 1..100 characters"));
    }
    let description = guild.description.trim().to_string();
    if description.chars().count() > 1000 {
        issues.push(ConfigIssue::new("guild.yaml", "description", "description must be at most 1000 characters"));
    }
    if let Some(icon) = &guild.icon {
        let ok = icon.starts_with("assets/")
            && !icon.contains("..")
            && !icon.contains('\\')
            && !icon.contains(':')
            && icon.len() <= 200;
        if !ok {
            issues.push(ConfigIssue::new("guild.yaml", "icon", "icon must be a relative path under assets/"));
        }
    }

    // roles
    let mut roles: Vec<RoleOut> = Vec::new();
    let mut role_keys: BTreeSet<String> = BTreeSet::new();
    let mut everyone_defined = false;
    if let Some(raw) = &files.roles_yaml {
        match serde_yaml::from_str::<RolesFile>(raw) {
            Err(e) => issues.push(ConfigIssue::new("roles.yaml", "", format!("invalid YAML: {e}"))),
            Ok(file) => {
                if file.version != 1 {
                    issues.push(ConfigIssue::new("roles.yaml", "version", "only version 1 is supported"));
                }
                if file.roles.len() > MAX_ROLES {
                    issues.push(ConfigIssue::new("roles.yaml", "roles", format!("at most {MAX_ROLES} roles are allowed")));
                }
                for (i, role) in file.roles.iter().enumerate() {
                    let path = format!("roles[{i}]");
                    let is_everyone = role.key == EVERYONE_KEY;
                    if !is_everyone && !valid_key(&role.key) {
                        issues.push(ConfigIssue::new("roles.yaml", format!("{path}.key"), "key must match [a-z0-9_-]{1,64}"));
                    }
                    if !role_keys.insert(role.key.clone()) {
                        issues.push(ConfigIssue::new("roles.yaml", format!("{path}.key"), format!("duplicate role key: {}", role.key)));
                    }
                    if is_everyone {
                        everyone_defined = true;
                    }
                    if role.name.trim().is_empty() || role.name.chars().count() > 64 {
                        issues.push(ConfigIssue::new("roles.yaml", format!("{path}.name"), "name must be 1..64 characters"));
                    }
                    let color = role.color.clone().unwrap_or_else(|| "#8A8D98".to_string());
                    if !valid_color(&color) {
                        issues.push(ConfigIssue::new("roles.yaml", format!("{path}.color"), "color must be #RRGGBB"));
                    }
                    if role.position.abs() > 10_000 {
                        issues.push(ConfigIssue::new("roles.yaml", format!("{path}.position"), "position out of range"));
                    }
                    let perms = parse_permission_list("roles.yaml", &format!("{path}.permissions"), &role.permissions, &mut issues);
                    roles.push(RoleOut { key: role.key.clone(), name: role.name.clone(), color, position: role.position, permissions: perms, managed_by_git: true });
                }
            }
        }
    }
    if !everyone_defined {
        roles.push(RoleOut { key: EVERYONE_KEY.to_string(), name: "@everyone".to_string(), color: "#8A8D98".to_string(), position: 0, permissions: DEFAULT_EVERYONE_PERMISSIONS, managed_by_git: true });
        role_keys.insert(EVERYONE_KEY.to_string());
    }
    // owner must always keep full access: everyone role cannot be stripped of view_channel
    if let Some(everyone) = roles.iter().find(|r| r.key == EVERYONE_KEY) {
        if everyone.permissions & 1 == 0 && everyone.permissions != 0 {
            issues.push(ConfigIssue::new("roles.yaml", "roles", "the @everyone role must keep view_channel"));
        }
    }

    // channels
    let mut categories: Vec<CategoryOut> = Vec::new();
    let mut channels: Vec<ChannelOut> = Vec::new();
    let mut category_keys: BTreeSet<String> = BTreeSet::new();
    let mut channel_keys: BTreeSet<String> = BTreeSet::new();
    if let Some(raw) = &files.channels_yaml {
        match serde_yaml::from_str::<ChannelsFile>(raw) {
            Err(e) => issues.push(ConfigIssue::new("channels.yaml", "", format!("invalid YAML: {e}"))),
            Ok(file) => {
                if file.version != 1 {
                    issues.push(ConfigIssue::new("channels.yaml", "version", "only version 1 is supported"));
                }
                if file.categories.len() > MAX_CATEGORIES {
                    issues.push(ConfigIssue::new("channels.yaml", "categories", format!("at most {MAX_CATEGORIES} categories are allowed")));
                }
                for (i, cat) in file.categories.iter().enumerate() {
                    let path = format!("categories[{i}]");
                    if !valid_key(&cat.key) {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.key"), "key must match [a-z0-9_-]{1,64}"));
                    }
                    if !category_keys.insert(cat.key.clone()) {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.key"), format!("duplicate category key: {}", cat.key)));
                    }
                    if cat.name.trim().is_empty() || cat.name.chars().count() > 64 {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.name"), "name must be 1..64 characters"));
                    }
                    if cat.position.abs() > 10_000 {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.position"), "position out of range"));
                    }
                    categories.push(CategoryOut { key: cat.key.clone(), name: cat.name.clone(), position: cat.position });
                }
                if file.channels.len() > MAX_CHANNELS {
                    issues.push(ConfigIssue::new("channels.yaml", "channels", format!("at most {MAX_CHANNELS} channels are allowed")));
                }
                for (i, ch) in file.channels.iter().enumerate() {
                    let path = format!("channels[{i}]");
                    if !valid_key(&ch.key) {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.key"), "key must match [a-z0-9_-]{1,64}"));
                    }
                    if !channel_keys.insert(ch.key.clone()) {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.key"), format!("duplicate channel key: {}", ch.key)));
                    }
                    if ch.name.trim().is_empty() || ch.name.chars().count() > 64 {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.name"), "name must be 1..64 characters"));
                    }
                    if !matches!(ch.channel_type.as_str(), "text" | "announcement" | "voice") {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.type"), "type must be text, announcement or voice"));
                    }
                    if let Some(cat) = &ch.category {
                        if !category_keys.contains(cat) {
                            issues.push(ConfigIssue::new("channels.yaml", format!("{path}.category"), format!("unknown category: {cat}")));
                        }
                    }
                    if ch.position.abs() > 10_000 {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.position"), "position out of range"));
                    }
                    if ch.topic.chars().count() > 500 {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.topic"), "topic must be at most 500 characters"));
                    }
                    if ch.permission_overrides.len() > MAX_OVERWRITES_PER_CHANNEL {
                        issues.push(ConfigIssue::new("channels.yaml", format!("{path}.permission_overrides"), format!("at most {MAX_OVERWRITES_PER_CHANNEL} overwrites per channel")));
                    }
                    let mut seen_roles = BTreeSet::new();
                    let mut overrides = Vec::new();
                    for (j, ov) in ch.permission_overrides.iter().enumerate() {
                        let opath = format!("{path}.permission_overrides[{j}]");
                        if !role_keys.contains(&ov.role) {
                            issues.push(ConfigIssue::new("channels.yaml", format!("{opath}.role"), format!("unknown role: {}", ov.role)));
                        }
                        if !seen_roles.insert(ov.role.clone()) {
                            issues.push(ConfigIssue::new("channels.yaml", format!("{opath}.role"), format!("duplicate overwrite for role: {}", ov.role)));
                        }
                        let allow = parse_permission_list("channels.yaml", &format!("{opath}.allow"), &ov.allow, &mut issues);
                        let deny = parse_permission_list("channels.yaml", &format!("{opath}.deny"), &ov.deny, &mut issues);
                        overrides.push(OverrideOut { role: ov.role.clone(), allow, deny });
                    }
                    channels.push(ChannelOut {
                        key: ch.key.clone(),
                        name: ch.name.clone(),
                        channel_type: ch.channel_type.clone(),
                        category: ch.category.clone(),
                        position: ch.position,
                        topic: ch.topic.clone(),
                        available: ch.channel_type != "voice",
                        overrides,
                    });
                }
            }
        }
    }

    // members.yaml (optional, switches role assignment to Git-managed)
    let mut members: Vec<MemberOut> = Vec::new();
    let mut members_managed = false;
    if let Some(raw) = &files.members_yaml {
        members_managed = true;
        match serde_yaml::from_str::<MembersFile>(raw) {
            Err(e) => issues.push(ConfigIssue::new("members.yaml", "", format!("invalid YAML: {e}"))),
            Ok(file) => {
                if file.version != 1 {
                    issues.push(ConfigIssue::new("members.yaml", "version", "only version 1 is supported"));
                }
                if file.members.len() > MAX_MEMBERS_ENTRIES {
                    issues.push(ConfigIssue::new("members.yaml", "members", format!("at most {MAX_MEMBERS_ENTRIES} entries are allowed")));
                }
                let mut seen_users = BTreeSet::new();
                for (i, m) in file.members.iter().enumerate() {
                    let path = format!("members[{i}]");
                    if uuid::Uuid::parse_str(&m.user_id).is_err() {
                        issues.push(ConfigIssue::new("members.yaml", format!("{path}.user_id"), "user_id must be a UUID"));
                    }
                    if !seen_users.insert(m.user_id.clone()) {
                        issues.push(ConfigIssue::new("members.yaml", format!("{path}.user_id"), "duplicate user_id"));
                    }
                    for role in &m.roles {
                        if !role_keys.contains(role) {
                            issues.push(ConfigIssue::new("members.yaml", format!("{path}.roles"), format!("unknown role: {role}")));
                        }
                    }
                    members.push(MemberOut { user_id: m.user_id.clone(), roles: m.roles.clone() });
                }
            }
        }
    }

    if !issues.is_empty() {
        return Err(issues);
    }

    Ok(GuildSnapshot {
        guild: GuildMeta { name, description, icon: guild.icon },
        categories,
        roles,
        channels,
        members,
        members_managed,
    })
}

/// Compute a member's effective guild permissions for one channel.
/// Order: @everyone + role union -> @everyone overwrite -> aggregated role
/// overwrites -> deny wins over allow. The owner always bypasses everything.
pub fn effective_permissions(
    is_owner: bool,
    everyone: u64,
    role_permissions: &[u64],
    overwrites: &[(String, u64, u64)],
) -> u64 {
    if is_owner {
        return ALL_PERMISSIONS;
    }
    let mut perms = everyone & ALL_PERMISSIONS;
    for role in role_permissions {
        perms |= role & ALL_PERMISSIONS;
    }
    if let Some((_, allow, deny)) = overwrites.iter().find(|(role, _, _)| role == EVERYONE_KEY) {
        perms = (perms | allow) & !deny;
    }
    let mut allow = 0u64;
    let mut deny = 0u64;
    for (role, a, d) in overwrites {
        if role != EVERYONE_KEY {
            allow |= *a;
            deny |= *d;
        }
    }
    ((perms | allow) & !deny) & ALL_PERMISSIONS
}

/// Roles assignable by an actor: strictly below the actor's highest role,
/// unless the actor is the owner.
pub fn can_assign_role(actor_is_owner: bool, actor_top_position: i32, target_position: i32) -> bool {
    actor_is_owner || target_position < actor_top_position
}

// ---- snapshot -> YAML (used for rollback patch / fork export) --------------

pub fn snapshot_to_yaml(snapshot: &GuildSnapshot) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let guild = format!(
        "version: 1\nname: {}\ndescription: {}\n",
        serde_json::to_string(&snapshot.guild.name).unwrap_or_else(|_| "\"\"".into()),
        serde_json::to_string(&snapshot.guild.description).unwrap_or_else(|_| "\"\"".into()),
    );
    out.insert("guild.yaml".to_string(), guild);
    let mut roles = String::from("version: 1\nroles:\n");
    for r in &snapshot.roles {
        roles.push_str(&format!(
            "  - key: {}\n    name: {}\n    color: \"{}\"\n    position: {}\n    permissions: [{}]\n",
            r.key,
            serde_json::to_string(&r.name).unwrap_or_default(),
            r.color,
            r.position,
            permission_names(r.permissions).join(", ")
        ));
    }
    out.insert("roles.yaml".to_string(), roles);
    let mut channels = String::from("version: 1\ncategories:\n");
    for c in &snapshot.categories {
        channels.push_str(&format!("  - key: {}\n    name: {}\n    position: {}\n", c.key, serde_json::to_string(&c.name).unwrap_or_default(), c.position));
    }
    channels.push_str("channels:\n");
    for ch in &snapshot.channels {
        channels.push_str(&format!(
            "  - key: {}\n    name: {}\n    type: {}\n    position: {}\n",
            ch.key, serde_json::to_string(&ch.name).unwrap_or_default(), ch.channel_type, ch.position
        ));
        if let Some(cat) = &ch.category {
            channels.push_str(&format!("    category: {cat}\n"));
        }
        if !ch.topic.is_empty() {
            channels.push_str(&format!("    topic: {}\n", serde_json::to_string(&ch.topic).unwrap_or_default()));
        }
        if !ch.overrides.is_empty() {
            channels.push_str("    permission_overrides:\n");
            for ov in &ch.overrides {
                channels.push_str(&format!("      - role: {}\n", ov.role));
                channels.push_str(&format!("        allow: [{}]\n", permission_names(ov.allow).join(", ")));
                channels.push_str(&format!("        deny: [{}]\n", permission_names(ov.deny).join(", ")));
            }
        }
    }
    out.insert("channels.yaml".to_string(), channels);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const GUILD: &str = "version: 1\nname: \"OpenCord Friends\"\ndescription: \"Small community\"\n";
    const ROLES: &str = "version: 1\nroles:\n  - key: moderator\n    name: \"Moderator\"\n    color: \"#FF7A45\"\n    position: 20\n    permissions: [view_channel, send_messages, manage_messages]\n  - key: member\n    name: \"Member\"\n    color: \"#8A8D98\"\n    position: 10\n    permissions: [view_channel, send_messages]\n";
    const CHANNELS: &str = "version: 1\ncategories:\n  - key: information\n    name: \"Info\"\n    position: 10\nchannels:\n  - key: general\n    name: general\n    type: text\n    category: information\n    position: 10\n    topic: \"General\"\n    permission_overrides:\n      - role: everyone\n        allow: [view_channel, send_messages]\n        deny: [attach_files]\n      - role: moderator\n        allow: [manage_messages, attach_files]\n  - key: announcements\n    name: announcements\n    type: announcement\n    category: information\n    position: 20\n";

    fn files() -> ConfigFiles {
        ConfigFiles { guild_yaml: GUILD.into(), roles_yaml: Some(ROLES.into()), channels_yaml: Some(CHANNELS.into()), members_yaml: None }
    }

    #[test]
    fn valid_config_produces_snapshot_with_implicit_everyone() {
        let snap = parse_and_validate(&files()).expect("valid config");
        assert_eq!(snap.guild.name, "OpenCord Friends");
        assert!(snap.roles.iter().any(|r| r.key == "everyone"));
        assert_eq!(snap.channels.len(), 2);
        assert!(snap.channels[0].available);
    }

    #[test]
    fn unknown_field_is_rejected_with_file_and_path() {
        let mut f = files();
        f.guild_yaml = format!("{}extra: 1\n", GUILD);
        let issues = parse_and_validate(&f).unwrap_err();
        assert_eq!(issues[0].file, "guild.yaml");
        assert!(issues[0].message.to_lowercase().contains("unknown field"), "{}", issues[0].message);
    }

    #[test]
    fn duplicate_role_key_is_rejected() {
        let mut f = files();
        f.roles_yaml = Some("version: 1\nroles:\n  - key: mod\n    name: A\n    permissions: []\n  - key: mod\n    name: B\n    permissions: []\n".into());
        let issues = parse_and_validate(&f).unwrap_err();
        assert!(issues.iter().any(|i| i.message.contains("duplicate role key")), "{issues:?}");
    }

    #[test]
    fn duplicate_permission_is_rejected() {
        let mut f = files();
        f.roles_yaml = Some("version: 1\nroles:\n  - key: mod\n    name: A\n    permissions: [speak, speak]\n".into());
        let issues = parse_and_validate(&f).unwrap_err();
        assert!(issues.iter().any(|i| i.message.contains("duplicate permission")));
    }

    #[test]
    fn unknown_role_reference_is_rejected() {
        let mut f = files();
        f.channels_yaml = Some("version: 1\nchannels:\n  - key: general\n    name: g\n    type: text\n    permission_overrides:\n      - role: ghost\n        allow: [view_channel]\n".into());
        let issues = parse_and_validate(&f).unwrap_err();
        assert!(issues.iter().any(|i| i.message.contains("unknown role: ghost")));
    }

    #[test]
    fn unsafe_yaml_constructs_are_rejected() {
        let mut f = files();
        f.guild_yaml = "version: 1\nname: &a boom\n".into();
        let issues = parse_and_validate(&f).unwrap_err();
        assert!(issues.iter().any(|i| i.message.contains("anchors")));
        let mut f = files();
        f.guild_yaml = "version: 1\nname: !!python/object x\n".into();
        assert!(parse_and_validate(&f).is_err());
    }

    #[test]
    fn oversized_file_is_rejected() {
        let mut f = files();
        f.channels_yaml = Some("x".repeat(MAX_CONFIG_FILE_BYTES + 1));
        let issues = parse_and_validate(&f).unwrap_err();
        assert!(issues.iter().any(|i| i.message.contains("larger than")));
    }

    #[test]
    fn version_must_be_one() {
        let mut f = files();
        f.guild_yaml = f.guild_yaml.replace("version: 1", "version: 2");
        assert!(parse_and_validate(&f).is_err());
    }

    #[test]
    fn permissions_owner_bypass_deny_precedence_and_union() {
        let moderator = permission_bit("manage_messages").unwrap();
        let send = permission_bit("send_messages").unwrap();
        let attach = permission_bit("attach_files").unwrap();
        // owner: everything, even with a deny-all overwrite
        assert_eq!(effective_permissions(true, 0, &[], &[("everyone".into(), 0, ALL_PERMISSIONS)]), ALL_PERMISSIONS);
        // base: everyone + roles, overwrite deny wins over allow
        let ow = vec![("everyone".to_string(), send, attach)];
        assert_eq!(effective_permissions(false, DEFAULT_EVERYONE_PERMISSIONS, &[moderator], &ow) & attach, 0);
        assert_eq!(effective_permissions(false, DEFAULT_EVERYONE_PERMISSIONS, &[moderator], &ow) & send, send);
        // role overwrite grant applies
        let ow = vec![("moderator".to_string(), attach, 0)];
        assert_eq!(effective_permissions(false, DEFAULT_EVERYONE_PERMISSIONS, &[moderator], &ow) & attach, attach);
        // both allow and deny on the same bit: deny wins
        let ow = vec![("moderator".to_string(), attach, attach)];
        assert_eq!(effective_permissions(false, DEFAULT_EVERYONE_PERMISSIONS, &[moderator], &ow) & attach, 0);
    }

    #[test]
    fn role_hierarchy_assignment() {
        assert!(!can_assign_role(false, 20, 20));
        assert!(!can_assign_role(false, 20, 30));
        assert!(can_assign_role(false, 20, 10));
        assert!(can_assign_role(true, 0, 100));
    }

    #[test]
    fn snapshot_yaml_round_trips() {
        let snap = parse_and_validate(&files()).unwrap();
        let yaml = snapshot_to_yaml(&snap);
        let again = parse_and_validate(&ConfigFiles {
            guild_yaml: yaml["guild.yaml"].clone(),
            roles_yaml: Some(yaml["roles.yaml"].clone()),
            channels_yaml: Some(yaml["channels.yaml"].clone()),
            members_yaml: None,
        }).expect("snapshot yaml must validate");
        assert_eq!(again.guild.name, snap.guild.name);
        assert_eq!(again.roles.len(), snap.roles.len());
        assert_eq!(again.channels.len(), snap.channels.len());
    }
}
