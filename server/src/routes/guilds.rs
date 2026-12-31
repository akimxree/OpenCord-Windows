//! Git-backed guilds ("servers as code"): CRUD, Git config sync, webhook,
//! revisions/rollback, fork, invites, members and role assignment.
//!
//! Source of truth for synced guilds is the Git repository. Rollback prepares
//! a patch and marks the guild as pending_merge; it never silently diverges.
//! Guild text messages stay disabled until group E2EE exists.

use axum::{
    body::Bytes,
    extract::{Path, State},
    http::HeaderMap,
    Json,
};
use base64::Engine;
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Row, Transaction};
use std::path::{Path as FsPath, PathBuf};
use uuid::Uuid;

use crate::error::AppError;
use crate::guild_config::{
    self, CategoryOut, ChannelOut, ConfigFiles, ConfigIssue, GuildMeta, GuildSnapshot, MemberOut,
    OverrideOut, RoleOut, ALL_PERMISSIONS, DEFAULT_EVERYONE_PERMISSIONS, EVERYONE_KEY,
    MAX_CONFIG_FILE_BYTES,
};
use crate::state::AppState;

/// Group messaging requires group E2EE (sender keys / MLS). Until that is
/// implemented the server refuses to store or relay plaintext guild messages.
pub const GUILD_MESSAGES_ENABLED: bool = false;

fn db_err(error: sqlx::Error, what: &'static str) -> AppError {
    tracing::error!(error = %error, what, "guild database operation failed");
    AppError::Internal
}

fn perm(name: &str) -> u64 {
    guild_config::permission_bit(name).unwrap_or(0)
}

fn perm_manage_guild() -> u64 { perm("manage_guild") }
fn perm_manage_roles() -> u64 { perm("manage_roles") }
fn perm_create_invites() -> u64 { perm("create_invites") }
fn perm_view_channel() -> u64 { perm("view_channel") }

// ---------------------------------------------------------------------------
// Pure validation helpers (unit-tested)
// ---------------------------------------------------------------------------

/// Server-side Git is a network boundary, not a general URL fetcher. Public
/// providers are allowed by default; self-host operators may add exact trusted
/// HTTPS hostnames, never user-supplied SSH/file URLs, credentials or ports.
fn remote_host(url:&str)->Result<String,&'static str>{
    let raw=url.trim();
    if raw.is_empty() || raw.len()>512 || raw.chars().any(|c|c.is_whitespace()||c.is_control()) { return Err("Некорректный URL"); }
    let parsed=reqwest::Url::parse(raw).map_err(|_|"Некорректный URL")?;
    if parsed.scheme()!="https" || parsed.port().is_some() || !parsed.username().is_empty() || parsed.password().is_some() || parsed.query().is_some() || parsed.fragment().is_some() { return Err("Разрешён только HTTPS без порта, учётных данных и параметров"); }
    let host=parsed.domain().ok_or("Требуется имя разрешённого Git-хоста")?;
    let authority=raw.strip_prefix("https://").and_then(|v|v.split('/').next()).ok_or("Некорректный HTTPS URL")?;
    if !authority.eq_ignore_ascii_case(host) { return Err("Некорректный Git-хост"); }
    let configured=std::env::var("OPENCORD_GUILD_GIT_HTTPS_HOSTS").unwrap_or_default();
    let allowed=["github.com","gitlab.com","bitbucket.org"].into_iter().chain(configured.split(',').map(str::trim)).any(|entry|host.eq_ignore_ascii_case(entry));
    if !allowed { return Err("Git-хост не разрешён администратором сервера"); }
    Ok(host.to_string())
}

pub fn validate_git_remote_url(url:&str)->Result<(),&'static str>{ remote_host(url).map(|_|()) }

fn public_git_ip(ip:std::net::IpAddr)->bool {
    match ip {
        std::net::IpAddr::V4(v)=>{
            let [a,b,c,_]=v.octets();
            !v.is_private()&&!v.is_loopback()&&!v.is_link_local()&&!v.is_multicast()&&!v.is_broadcast()&&!v.is_documentation()&&!v.is_unspecified()
                && a!=0 && a<224 && !(a==100&&(64..=127).contains(&b)) && !(a==192&&b==0&&c==0) && !(a==198&&(b==18||b==19))
        },
        std::net::IpAddr::V6(v)=>{let segments=v.segments();(segments[0]&0xe000)==0x2000 && !(segments[0]==0x2001 && segments[1]==0xdb8)}
    }
}

async fn pinned_git_resolve(url:&str)->Result<Option<String>,String>{
    // Existing local repository fixtures are strictly unit-test-only.
    if cfg!(test)&&url.starts_with("file:///"){return Ok(None);}
    let host=remote_host(url).map_err(str::to_string)?;
    let addresses=tokio::time::timeout(std::time::Duration::from_secs(8),tokio::net::lookup_host((host.as_str(),443))).await.map_err(|_|"Git DNS timeout".to_string())?.map_err(|_|"Git DNS lookup failed".to_string())?.map(|a|a.ip()).collect::<Vec<_>>();
    if addresses.is_empty() || addresses.iter().any(|ip|!public_git_ip(*ip)){return Err("Git host resolves to a non-public address".into());}
    // Git/libcurl pin this exact prevalidated address, preventing a second
    // lookup (DNS rebinding) between validation and network connection.
    let selected=addresses.iter().find(|ip|ip.is_ipv4()).unwrap_or(&addresses[0]);
    let address=match selected{std::net::IpAddr::V4(v)=>v.to_string(),std::net::IpAddr::V6(v)=>format!("[{v}]")};
    Ok(Some(format!("{host}:443:{address}")))
}

pub fn validate_branch_name(branch: &str) -> Result<(), &'static str> {
    if branch.is_empty() || branch.len() > 100 {
        return Err("Некорректное имя ветки");
    }
    if branch.starts_with('-') || branch.starts_with('/') || branch.ends_with('/')
        || branch.ends_with('.') || branch.ends_with(".lock")
    {
        return Err("Некорректное имя ветки");
    }
    if branch.contains("..") || branch.contains("//") || branch.contains("@{") || branch.contains('\\') {
        return Err("Некорректное имя ветки");
    }
    if !branch
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/'))
    {
        return Err("Некорректное имя ветки");
    }
    Ok(())
}

/// config_path is a relative directory inside the repository. No absolute
/// paths, no traversal, no drive letters.
pub fn validate_config_path(path: &str) -> Result<(), &'static str> {
    if path.is_empty() {
        return Ok(());
    }
    if path.len() > 200 {
        return Err("config_path слишком длинный");
    }
    if path.starts_with('/') || path.contains('\\') || path.contains(':') {
        return Err("config_path должен быть относительным путём внутри репозитория");
    }
    for segment in path.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err("config_path не должен содержать пустых сегментов, . или ..");
        }
        if !segment
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        {
            return Err("config_path содержит недопустимые символы");
        }
    }
    Ok(())
}

/// GitHub-style webhook: X-Hub-Signature-256: sha256=<hex hmac>.
pub fn verify_webhook_signature(secret: &[u8], body: &[u8], header: &str) -> bool {
    let Some(hex_sig) = header.trim().strip_prefix("sha256=") else {
        return false;
    };
    let Ok(provided) = hex::decode(hex_sig) else {
        return false;
    };
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(secret) else {
        return false;
    };
    mac.update(body);
    mac.verify_slice(&provided).is_ok()
}

pub fn hmac_sha256_hex(secret: &[u8], body: &[u8]) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).expect("hmac accepts any key length");
    mac.update(body);
    hex::encode(mac.finalize().into_bytes())
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}

/// Removes the remote URL and embedded credentials from Git error output.
pub fn scrub_secrets(text: &str, url: &str) -> String {
    let mut out = text.replace(url, "<remote>");
    let mut cursor = 0usize;
    while let Some(rel) = out[cursor..].find("://") {
        let after = cursor + rel + 3;
        let rest = &out[after..];
        let end = rest
            .find(|c: char| {
                c == '/' || c == ' ' || c == '\n' || c == '\r' || c == '"' || c == '\'' || c == '>'
            })
            .unwrap_or(rest.len());
        if let Some(at) = rest[..end].rfind('@') {
            out = format!("{}***@{}", &out[..after], &rest[at + 1..]);
            cursor = after + 4;
        } else {
            cursor = after;
        }
    }
    if out.len() > 2000 {
        let mut cut = 2000;
        while !out.is_char_boundary(cut) {
            cut -= 1;
        }
        out.truncate(cut);
    }
    out
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

// ---------------------------------------------------------------------------
// Git sync (git CLI, isolated directory per guild, single-flight)
// ---------------------------------------------------------------------------

pub(crate) enum FetchError {
    Git(String),
    Invalid(Vec<ConfigIssue>),
}

async fn git(args: &[String], resolve:Option<&str>) -> Result<std::process::Output, String> {
    use tokio::io::AsyncReadExt;
    async fn read_limited(reader:impl tokio::io::AsyncRead+Unpin)->Result<Vec<u8>,String>{
        const MAX_OUTPUT:usize=1024*1024;
        let mut bytes=Vec::new();reader.take((MAX_OUTPUT+1) as u64).read_to_end(&mut bytes).await.map_err(|_|"Git output unavailable".to_string())?;
        if bytes.len()>MAX_OUTPUT{return Err("Git output limit exceeded".into());}Ok(bytes)
    }
    let mut command=tokio::process::Command::new("git");
    command.env_clear();
    if let Some(path)=std::env::var_os("PATH"){command.env("PATH",path);}
    #[cfg(windows)]
    if let Some(root)=std::env::var_os("SystemRoot"){command.env("SystemRoot",root);}
    let null=if cfg!(windows){"NUL"}else{"/dev/null"};
    command.env("GIT_CONFIG_NOSYSTEM","1").env("GIT_CONFIG_GLOBAL",null)
        .env("GIT_TERMINAL_PROMPT","0").env("GCM_INTERACTIVE","never").env("GIT_ASKPASS", "echo")
        .arg("-c").arg("core.hooksPath=.git/opencord-disabled-hooks")
        .arg("-c").arg("submodule.recurse=false")
        .arg("-c").arg("protocol.allow=never")
        .arg("-c").arg("protocol.https.allow=always")
        .arg("-c").arg(if cfg!(test){"protocol.file.allow=always"}else{"protocol.file.allow=never"})
        .arg("-c").arg("protocol.ext.allow=never")
        .arg("-c").arg("core.fsmonitor=false")
        .arg("-c").arg("credential.helper=")
        .arg("-c").arg("http.proxy=")
        .arg("-c").arg("http.followRedirects=false")
        .arg("-c").arg("http.sslVerify=true");
    if let Some(resolve)=resolve{command.arg("-c").arg(format!("http.curloptResolve={resolve}"));}
    command.args(args).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
    let mut child=command.spawn().map_err(|e|format!("не удалось запустить git: {e}"))?;
    let stdout=child.stdout.take().ok_or("Git output unavailable")?;
    let stderr=child.stderr.take().ok_or("Git output unavailable")?;
    let work=async{let (stdout,stderr)=tokio::try_join!(read_limited(stdout),read_limited(stderr))?;let status=child.wait().await.map_err(|_|"Git wait failed".to_string())?;Ok(std::process::Output{status,stdout,stderr})};
    tokio::time::timeout(std::time::Duration::from_secs(45),work).await.map_err(|_|"Git timeout".to_string())?
}

fn output_text(output: &std::process::Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if stderr.is_empty() {
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    } else {
        stderr
    }
}

async fn read_config_file(repo_dir: &FsPath, file: &FsPath) -> Result<String, String> {
    let canon_repo = tokio::fs::canonicalize(repo_dir)
        .await
        .map_err(|e| format!("репозиторий недоступен: {e}"))?;
    let canon = match tokio::fs::canonicalize(file).await {
        Ok(path) => path,
        Err(_) => return Err("NOT_FOUND".to_string()),
    };
    if !canon.starts_with(&canon_repo) {
        return Err("файл указывает за пределы репозитория".to_string());
    }
    let meta = tokio::fs::metadata(&canon)
        .await
        .map_err(|e| format!("файл недоступен: {e}"))?;
    if !meta.is_file() {
        return Err("ожидается обычный файл".to_string());
    }
    if meta.len() as usize > MAX_CONFIG_FILE_BYTES {
        return Err(format!(
            "файл больше {} байт",
            MAX_CONFIG_FILE_BYTES
        ));
    }
    tokio::fs::read_to_string(&canon)
        .await
        .map_err(|e| format!("файл не читается как UTF-8: {e}"))
}

async fn read_optional(repo_dir: &FsPath, dir: &FsPath, name: &str) -> Result<Option<String>, ConfigIssue> {
    match read_config_file(repo_dir, &dir.join(name)).await {
        Ok(text) => Ok(Some(text)),
        Err(err) if err == "NOT_FOUND" => Ok(None),
        Err(err) => Err(ConfigIssue::new(name, "", err)),
    }
}

/// Clones or updates the isolated mirror and parses the config files.
/// Returns (commit_sha, validated snapshot).
pub(crate) async fn fetch_snapshot(
    url: &str,
    branch: &str,
    config_path: &str,
    repo_dir: &FsPath,
) -> Result<(String, GuildSnapshot), FetchError> {
    let resolve=pinned_git_resolve(url).await.map_err(FetchError::Git)?;
    if let Some(parent) = repo_dir.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| FetchError::Git(format!("каталог данных: {e}")))?;
    }
    let repo_s = repo_dir.to_string_lossy().to_string();
    let has_repo = repo_dir.join(".git").exists();
    if !has_repo {
        if repo_dir.exists() {
            let _ = tokio::fs::remove_dir_all(repo_dir).await;
        }
        let out = git(&[
            "clone".into(),
            "--depth".into(),
            "1".into(),
            "--single-branch".into(),
            "--branch".into(),
            branch.to_string(),
            "--no-recurse-submodules".into(),
            "--".into(),
            url.to_string(),
            repo_s.clone(),
        ],resolve.as_deref())
        .await
        .map_err(FetchError::Git)?;
        if !out.status.success() {
            return Err(FetchError::Git(output_text(&out)));
        }
    } else {
        let out = git(&[
            "-C".into(),
            repo_s.clone(),
            "remote".into(),
            "set-url".into(),
            "origin".into(),
            "--".into(),
            url.to_string(),
        ],resolve.as_deref())
        .await
        .map_err(FetchError::Git)?;
        if !out.status.success() {
            return Err(FetchError::Git(output_text(&out)));
        }
        let out = git(&[
            "-C".into(),
            repo_s.clone(),
            "fetch".into(),
            "--depth".into(),
            "1".into(),
            "--no-tags".into(),
            "origin".into(),
            branch.to_string(),
        ],resolve.as_deref())
        .await
        .map_err(FetchError::Git)?;
        if !out.status.success() {
            return Err(FetchError::Git(output_text(&out)));
        }
        let out = git(&[
            "-C".into(),
            repo_s.clone(),
            "reset".into(),
            "--hard".into(),
            "FETCH_HEAD".into(),
        ],resolve.as_deref())
        .await
        .map_err(FetchError::Git)?;
        if !out.status.success() {
            return Err(FetchError::Git(output_text(&out)));
        }
    }
    let out = git(&["-C".into(), repo_s.clone(), "rev-parse".into(), "HEAD".into()],resolve.as_deref())
        .await
        .map_err(FetchError::Git)?;
    if !out.status.success() {
        return Err(FetchError::Git(output_text(&out)));
    }
    let commit = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !(commit.len() == 40 || commit.len() == 64)
        || !commit.chars().all(|c| c.is_ascii_hexdigit())
    {
        return Err(FetchError::Git("некорректный идентификатор коммита".into()));
    }
    let base: PathBuf = if config_path.is_empty() {
        repo_dir.to_path_buf()
    } else {
        repo_dir.join(config_path)
    };

    let guild_yaml = match read_config_file(repo_dir, &base.join("guild.yaml")).await {
        Ok(text) => text,
        Err(err) if err == "NOT_FOUND" => {
            return Err(FetchError::Invalid(vec![ConfigIssue::new(
                "guild.yaml",
                "",
                "файл guild.yaml не найден в каталоге конфигурации",
            )]))
        }
        Err(err) => return Err(FetchError::Invalid(vec![ConfigIssue::new("guild.yaml", "", err)])),
    };
    let mut issues: Vec<ConfigIssue> = Vec::new();
    let roles_yaml = match read_optional(repo_dir, &base, "roles.yaml").await {
        Ok(v) => v,
        Err(issue) => { issues.push(issue); None }
    };
    let channels_yaml = match read_optional(repo_dir, &base, "channels.yaml").await {
        Ok(v) => v,
        Err(issue) => { issues.push(issue); None }
    };
    let members_yaml = match read_optional(repo_dir, &base, "members.yaml").await {
        Ok(v) => v,
        Err(issue) => { issues.push(issue); None }
    };
    if !issues.is_empty() {
        return Err(FetchError::Invalid(issues));
    }
    let files = ConfigFiles { guild_yaml, roles_yaml, channels_yaml, members_yaml };
    match guild_config::parse_and_validate(&files) {
        Ok(snapshot) => Ok((commit, snapshot)),
        Err(issues) => Err(FetchError::Invalid(issues)),
    }
}

// ---------------------------------------------------------------------------
// Row helpers and DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub(crate) struct GuildRow {
    pub id: Uuid,
    pub name: String,
    pub description: String,
    pub owner_id: Uuid,
    pub git_remote_url: Option<String>,
    pub git_branch: String,
    pub config_path: String,
    pub last_applied_commit: Option<String>,
    pub active_revision_id: Option<Uuid>,
    pub sync_status: String,
    pub sync_error: Option<String>,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub webhook_secret: Option<String>,
    pub role_assignment_mode: String,
    pub created_at: DateTime<Utc>,
}

fn guild_from_row(row: &sqlx::postgres::PgRow) -> Result<GuildRow, AppError> {
    Ok(GuildRow {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        name: row.try_get("name").map_err(|_| AppError::Internal)?,
        description: row.try_get("description").map_err(|_| AppError::Internal)?,
        owner_id: row.try_get("owner_id").map_err(|_| AppError::Internal)?,
        git_remote_url: row.try_get("git_remote_url").map_err(|_| AppError::Internal)?,
        git_branch: row.try_get("git_branch").map_err(|_| AppError::Internal)?,
        config_path: row.try_get("config_path").map_err(|_| AppError::Internal)?,
        last_applied_commit: row.try_get("last_applied_commit").map_err(|_| AppError::Internal)?,
        active_revision_id: row.try_get("active_revision_id").map_err(|_| AppError::Internal)?,
        sync_status: row.try_get("sync_status").map_err(|_| AppError::Internal)?,
        sync_error: row.try_get("sync_error").map_err(|_| AppError::Internal)?,
        last_synced_at: row.try_get("last_synced_at").map_err(|_| AppError::Internal)?,
        webhook_secret: row.try_get("webhook_secret").map_err(|_| AppError::Internal)?,
        role_assignment_mode: row.try_get("role_assignment_mode").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
    })
}

const GUILD_COLS: &str = "id, name, description, owner_id, git_remote_url, git_branch, config_path, last_applied_commit, active_revision_id, sync_status, sync_error, last_synced_at, webhook_secret, role_assignment_mode, created_at";

pub(crate) async fn load_guild(db: &PgPool, id: Uuid) -> Result<GuildRow, AppError> {
    let row = sqlx::query(&format!("SELECT {GUILD_COLS} FROM guilds WHERE id=$1"))
        .bind(id)
        .fetch_optional(db)
        .await
        .map_err(|e| db_err(e, "guild load failed"))?
        .ok_or(AppError::NotFound)?;
    guild_from_row(&row)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuildDto {
    pub id: Uuid,
    pub name: String,
    pub description: String,
    pub owner_id: Uuid,
    pub git_remote_url: Option<String>,
    pub git_branch: String,
    pub config_path: String,
    pub last_applied_commit: Option<String>,
    pub active_revision_id: Option<Uuid>,
    pub sync_status: String,
    pub sync_error: Option<String>,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub role_assignment_mode: String,
    pub messages_enabled: bool,
    pub created_at: DateTime<Utc>,
}

impl From<&GuildRow> for GuildDto {
    fn from(g: &GuildRow) -> Self {
        Self {
            id: g.id,
            name: g.name.clone(),
            description: g.description.clone(),
            owner_id: g.owner_id,
            git_remote_url: g.git_remote_url.clone().filter(|url|validate_git_remote_url(url).is_ok()),
            git_branch: g.git_branch.clone(),
            config_path: g.config_path.clone(),
            last_applied_commit: g.last_applied_commit.clone(),
            active_revision_id: g.active_revision_id,
            sync_status: g.sync_status.clone(),
            sync_error: g.sync_error.clone(),
            last_synced_at: g.last_synced_at,
            role_assignment_mode: g.role_assignment_mode.clone(),
            messages_enabled: GUILD_MESSAGES_ENABLED,
            created_at: g.created_at,
        }
    }
}

async fn is_member(db: &PgPool, guild_id: Uuid, user_id: Uuid) -> Result<bool, AppError> {
    sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM guild_members WHERE guild_id=$1 AND user_id=$2)",
    )
    .bind(guild_id)
    .bind(user_id)
    .fetch_one(db)
    .await
    .map_err(|e| db_err(e, "membership lookup failed"))
}

/// Base guild permissions (without channel overwrites). None when the user is
/// not a member of the guild.
async fn base_permissions(db: &PgPool, guild: &GuildRow, user_id: Uuid) -> Result<Option<u64>, AppError> {
    if !is_member(db, guild.id, user_id).await? {
        return Ok(None);
    }
    if guild.owner_id == user_id {
        return Ok(Some(ALL_PERMISSIONS));
    }
    let everyone: Option<i64> = sqlx::query_scalar(
        "SELECT permissions FROM guild_roles WHERE guild_id=$1 AND key=$2",
    )
    .bind(guild.id)
    .bind(EVERYONE_KEY)
    .fetch_optional(db)
    .await
    .map_err(|e| db_err(e, "everyone role lookup failed"))?;
    let mut perms = everyone
        .map(|v| v as u64)
        .unwrap_or(DEFAULT_EVERYONE_PERMISSIONS)
        & ALL_PERMISSIONS;
    let role_perms: Vec<i64> = sqlx::query_scalar(
        "SELECT r.permissions FROM guild_member_roles mr JOIN guild_roles r ON r.guild_id=mr.guild_id AND r.key=mr.role_key WHERE mr.guild_id=$1 AND mr.user_id=$2",
    )
    .bind(guild.id)
    .bind(user_id)
    .fetch_all(db)
    .await
    .map_err(|e| db_err(e, "member role lookup failed"))?;
    for value in role_perms {
        perms |= (value as u64) & ALL_PERMISSIONS;
    }
    Ok(Some(perms & ALL_PERMISSIONS))
}

async fn require_perm(
    db: &PgPool,
    guild: &GuildRow,
    user_id: Uuid,
    required: u64,
) -> Result<u64, AppError> {
    let perms = base_permissions(db, guild, user_id)
        .await?
        .ok_or(AppError::NotFound)?;
    if perms & required == 0 {
        return Err(AppError::Forbidden);
    }
    Ok(perms)
}

async fn audit_tx(
    tx: &mut Transaction<'_, Postgres>,
    guild_id: Uuid,
    actor: Option<Uuid>,
    action: &str,
    detail: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO guild_audit_events (id, guild_id, actor_id, action, detail) VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(Uuid::new_v4())
    .bind(guild_id)
    .bind(actor)
    .bind(action)
    .bind(detail)
    .execute(&mut **tx)
    .await
    .map_err(|e| db_err(e, "audit insert failed"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Snapshot <-> database
// ---------------------------------------------------------------------------

async fn apply_snapshot_tx(
    tx: &mut Transaction<'_, Postgres>,
    guild_id: Uuid,
    snapshot: &GuildSnapshot,
) -> Result<(), AppError> {
    let mut role_keys: Vec<String> = Vec::with_capacity(snapshot.roles.len());
    for r in &snapshot.roles {
        sqlx::query(
            "INSERT INTO guild_roles (guild_id, key, name, color, position, permissions, managed_by_git) VALUES ($1,$2,$3,$4,$5,$6,TRUE) ON CONFLICT (guild_id, key) DO UPDATE SET name=EXCLUDED.name, color=EXCLUDED.color, position=EXCLUDED.position, permissions=EXCLUDED.permissions, managed_by_git=TRUE",
        )
        .bind(guild_id)
        .bind(&r.key)
        .bind(&r.name)
        .bind(&r.color)
        .bind(r.position)
        .bind(r.permissions as i64)
        .execute(&mut **tx)
        .await
        .map_err(|e| db_err(e, "role upsert failed"))?;
        role_keys.push(r.key.clone());
    }
    sqlx::query("DELETE FROM guild_roles WHERE guild_id=$1 AND NOT (key = ANY($2))")
        .bind(guild_id)
        .bind(&role_keys)
        .execute(&mut **tx)
        .await
        .map_err(|e| db_err(e, "role prune failed"))?;

    let mut category_keys: Vec<String> = Vec::with_capacity(snapshot.categories.len());
    for c in &snapshot.categories {
        sqlx::query(
            "INSERT INTO guild_categories (guild_id, key, name, position) VALUES ($1,$2,$3,$4) ON CONFLICT (guild_id, key) DO UPDATE SET name=EXCLUDED.name, position=EXCLUDED.position",
        )
        .bind(guild_id)
        .bind(&c.key)
        .bind(&c.name)
        .bind(c.position)
        .execute(&mut **tx)
        .await
        .map_err(|e| db_err(e, "category upsert failed"))?;
        category_keys.push(c.key.clone());
    }
    sqlx::query("DELETE FROM guild_categories WHERE guild_id=$1 AND NOT (key = ANY($2))")
        .bind(guild_id)
        .bind(&category_keys)
        .execute(&mut **tx)
        .await
        .map_err(|e| db_err(e, "category prune failed"))?;

    let mut channel_keys: Vec<String> = Vec::with_capacity(snapshot.channels.len());
    for ch in &snapshot.channels {
        sqlx::query(
            "INSERT INTO guild_channels (guild_id, key, name, type, category, position, topic, archived_at) VALUES ($1,$2,$3,$4,$5,$6,$7,NULL) ON CONFLICT (guild_id, key) DO UPDATE SET name=EXCLUDED.name, type=EXCLUDED.type, category=EXCLUDED.category, position=EXCLUDED.position, topic=EXCLUDED.topic, archived_at=NULL",
        )
        .bind(guild_id)
        .bind(&ch.key)
        .bind(&ch.name)
        .bind(&ch.channel_type)
        .bind(&ch.category)
        .bind(ch.position)
        .bind(&ch.topic)
        .execute(&mut **tx)
        .await
        .map_err(|e| db_err(e, "channel upsert failed"))?;
        channel_keys.push(ch.key.clone());
    }
    // Removed channels are archived, never deleted: history must survive.
    sqlx::query(
        "UPDATE guild_channels SET archived_at=now() WHERE guild_id=$1 AND archived_at IS NULL AND NOT (key = ANY($2))",
    )
    .bind(guild_id)
    .bind(&channel_keys)
    .execute(&mut **tx)
    .await
    .map_err(|e| db_err(e, "channel archive failed"))?;

    sqlx::query("DELETE FROM guild_channel_overwrites WHERE guild_id=$1")
        .bind(guild_id)
        .execute(&mut **tx)
        .await
        .map_err(|e| db_err(e, "overwrite reset failed"))?;
    for ch in &snapshot.channels {
        for ov in &ch.overrides {
            sqlx::query(
                "INSERT INTO guild_channel_overwrites (guild_id, channel_key, role_key, allow, deny) VALUES ($1,$2,$3,$4,$5)",
            )
            .bind(guild_id)
            .bind(&ch.key)
            .bind(&ov.role)
            .bind(ov.allow as i64)
            .bind(ov.deny as i64)
            .execute(&mut **tx)
            .await
            .map_err(|e| db_err(e, "overwrite insert failed"))?;
        }
    }

    if snapshot.members_managed {
        sqlx::query("DELETE FROM guild_member_roles WHERE guild_id=$1 AND source='git'")
            .bind(guild_id)
            .execute(&mut **tx)
            .await
            .map_err(|e| db_err(e, "git member roles reset failed"))?;
        for member in &snapshot.members {
            let Ok(user_id) = Uuid::parse_str(&member.user_id) else {
                continue;
            };
            for role_key in &member.roles {
                // Only existing members receive roles; unknown users are skipped.
                sqlx::query(
                    "INSERT INTO guild_member_roles (guild_id, user_id, role_key, source) SELECT $1, m.user_id, $3, 'git' FROM guild_members m WHERE m.guild_id=$1 AND m.user_id=$2 ON CONFLICT (guild_id, user_id, role_key) DO NOTHING",
                )
                .bind(guild_id)
                .bind(user_id)
                .bind(role_key)
                .execute(&mut **tx)
                .await
                .map_err(|e| db_err(e, "git member role insert failed"))?;
            }
        }
    }
    Ok(())
}

async fn snapshot_from_db(db: &PgPool, guild: &GuildRow) -> Result<GuildSnapshot, AppError> {
    let role_rows = sqlx::query(
        "SELECT key, name, color, position, permissions, managed_by_git FROM guild_roles WHERE guild_id=$1 ORDER BY position DESC, key ASC",
    )
    .bind(guild.id)
    .fetch_all(db)
    .await
    .map_err(|e| db_err(e, "roles query failed"))?;
    let mut roles = Vec::new();
    for row in &role_rows {
        roles.push(RoleOut {
            key: row.try_get("key").map_err(|_| AppError::Internal)?,
            name: row.try_get("name").map_err(|_| AppError::Internal)?,
            color: row.try_get("color").map_err(|_| AppError::Internal)?,
            position: row.try_get("position").map_err(|_| AppError::Internal)?,
            permissions: row.try_get::<i64, _>("permissions").map_err(|_| AppError::Internal)? as u64,
            managed_by_git: row.try_get("managed_by_git").map_err(|_| AppError::Internal)?,
        });
    }
    let category_rows = sqlx::query(
        "SELECT key, name, position FROM guild_categories WHERE guild_id=$1 ORDER BY position ASC, key ASC",
    )
    .bind(guild.id)
    .fetch_all(db)
    .await
    .map_err(|e| db_err(e, "categories query failed"))?;
    let mut categories = Vec::new();
    for row in &category_rows {
        categories.push(CategoryOut {
            key: row.try_get("key").map_err(|_| AppError::Internal)?,
            name: row.try_get("name").map_err(|_| AppError::Internal)?,
            position: row.try_get("position").map_err(|_| AppError::Internal)?,
        });
    }
    let overwrite_rows = sqlx::query(
        "SELECT channel_key, role_key, allow, deny FROM guild_channel_overwrites WHERE guild_id=$1 ORDER BY role_key ASC",
    )
    .bind(guild.id)
    .fetch_all(db)
    .await
    .map_err(|e| db_err(e, "overwrites query failed"))?;
    let mut overwrites: Vec<(String, OverrideOut)> = Vec::new();
    for row in &overwrite_rows {
        overwrites.push((
            row.try_get("channel_key").map_err(|_| AppError::Internal)?,
            OverrideOut {
                role: row.try_get("role_key").map_err(|_| AppError::Internal)?,
                allow: row.try_get::<i64, _>("allow").map_err(|_| AppError::Internal)? as u64,
                deny: row.try_get::<i64, _>("deny").map_err(|_| AppError::Internal)? as u64,
            },
        ));
    }
    let channel_rows = sqlx::query(
        "SELECT key, name, type, category, position, topic, archived_at FROM guild_channels WHERE guild_id=$1 AND archived_at IS NULL ORDER BY position ASC, key ASC",
    )
    .bind(guild.id)
    .fetch_all(db)
    .await
    .map_err(|e| db_err(e, "channels query failed"))?;
    let mut channels = Vec::new();
    for row in &channel_rows {
        let key: String = row.try_get("key").map_err(|_| AppError::Internal)?;
        let channel_type: String = row.try_get("type").map_err(|_| AppError::Internal)?;
        channels.push(ChannelOut {
            available: channel_type != "voice",
            overrides: overwrites
                .iter()
                .filter(|(ck, _)| *ck == key)
                .map(|(_, ov)| ov.clone())
                .collect(),
            key,
            name: row.try_get("name").map_err(|_| AppError::Internal)?,
            channel_type,
            category: row.try_get("category").map_err(|_| AppError::Internal)?,
            position: row.try_get("position").map_err(|_| AppError::Internal)?,
            topic: row.try_get("topic").map_err(|_| AppError::Internal)?,
        });
    }
    let member_role_rows = sqlx::query(
        "SELECT user_id, role_key FROM guild_member_roles WHERE guild_id=$1 ORDER BY user_id, role_key",
    )
    .bind(guild.id)
    .fetch_all(db)
    .await
    .map_err(|e| db_err(e, "member roles query failed"))?;
    let mut members: Vec<MemberOut> = Vec::new();
    for row in &member_role_rows {
        let user_id: Uuid = row.try_get("user_id").map_err(|_| AppError::Internal)?;
        let role_key: String = row.try_get("role_key").map_err(|_| AppError::Internal)?;
        let id = user_id.to_string();
        match members.iter_mut().find(|m| m.user_id == id) {
            Some(existing) => existing.roles.push(role_key),
            None => members.push(MemberOut { user_id: id, roles: vec![role_key] }),
        }
    }
    Ok(GuildSnapshot {
        guild: GuildMeta {
            name: guild.name.clone(),
            description: guild.description.clone(),
            icon: None,
        },
        categories,
        roles,
        channels,
        members,
        members_managed: false,
    })
}

// ---------------------------------------------------------------------------
// Sync orchestration
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SyncOutcome {
    pub status: String,
    pub commit: Option<String>,
    pub changed: bool,
    pub error: Option<String>,
    pub issues: Vec<ConfigIssue>,
}

async fn record_sync_failure(
    db: &PgPool,
    guild_id: Uuid,
    actor: Option<Uuid>,
    message: &str,
    issues: &[ConfigIssue],
) -> Result<(), AppError> {
    let mut tx = db.begin().await.map_err(|e| db_err(e, "sync failure tx begin"))?;
    sqlx::query("UPDATE guilds SET sync_status='error', sync_error=$2 WHERE id=$1")
        .bind(guild_id)
        .bind(message)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_err(e, "sync error persist failed"))?;
    audit_tx(
        &mut tx,
        guild_id,
        actor,
        "config.sync.failed",
        serde_json::json!({ "error": message, "issues": issues }),
    )
    .await?;
    tx.commit().await.map_err(|e| db_err(e, "sync failure tx commit"))?;
    Ok(())
}

async fn apply_synced_snapshot(
    state: &AppState,
    guild: &GuildRow,
    commit: &str,
    snapshot: &GuildSnapshot,
    actor: Option<Uuid>,
) -> Result<Uuid, AppError> {
    let mut tx = state.db.begin().await.map_err(|e| db_err(e, "sync tx begin"))?;
    apply_snapshot_tx(&mut tx, guild.id, snapshot).await?;
    let revision_id = Uuid::new_v4();
    let snapshot_json = serde_json::to_value(snapshot).map_err(|_| AppError::Internal)?;
    sqlx::query(
        "INSERT INTO guild_config_revisions (id, guild_id, commit_sha, snapshot, source, applied_by) VALUES ($1,$2,$3,$4,'sync',$5)",
    )
    .bind(revision_id)
    .bind(guild.id)
    .bind(commit)
    .bind(snapshot_json)
    .bind(actor)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_err(e, "revision insert failed"))?;
    let role_mode = if snapshot.members_managed { "git" } else { "db" };
    sqlx::query(
        "UPDATE guilds SET name=$2, description=$3, active_revision_id=$4, last_applied_commit=$5, sync_status='ok', sync_error=NULL, last_synced_at=now(), role_assignment_mode=$6 WHERE id=$1",
    )
    .bind(guild.id)
    .bind(&snapshot.guild.name)
    .bind(&snapshot.guild.description)
    .bind(revision_id)
    .bind(commit)
    .bind(role_mode)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_err(e, "guild sync update failed"))?;
    audit_tx(
        &mut tx,
        guild.id,
        actor,
        "config.sync.applied",
        serde_json::json!({
            "commit": commit,
            "revisionId": revision_id,
            "roles": snapshot.roles.len(),
            "channels": snapshot.channels.len(),
            "membersManaged": snapshot.members_managed,
        }),
    )
    .await?;
    tx.commit().await.map_err(|e| db_err(e, "sync tx commit"))?;
    Ok(revision_id)
}

async fn sync_guild_inner(
    state: &AppState,
    guild_id: Uuid,
    actor: Option<Uuid>,
) -> Result<SyncOutcome, AppError> {
    let guild = load_guild(&state.db, guild_id).await?;
    let Some(url) = guild.git_remote_url.clone() else {
        let message = "У гильдии не настроен Git-репозиторий";
        record_sync_failure(&state.db, guild_id, actor, message, &[]).await?;
        return Ok(SyncOutcome {
            status: "error".into(),
            commit: None,
            changed: false,
            error: Some(message.into()),
            issues: vec![],
        });
    };
    if validate_git_remote_url(&url).is_err()
        || validate_branch_name(&guild.git_branch).is_err()
        || validate_config_path(&guild.config_path).is_err()
    {
        let message = "Некорректные параметры Git-синхронизации гильдии";
        record_sync_failure(&state.db, guild_id, actor, message, &[]).await?;
        return Ok(SyncOutcome {
            status: "error".into(),
            commit: None,
            changed: false,
            error: Some(message.into()),
            issues: vec![],
        });
    }
    let repo_dir = state.storage_dir.join("git").join(guild.id.to_string());
    match fetch_snapshot(&url, &guild.git_branch, &guild.config_path, &repo_dir).await {
        Err(FetchError::Git(raw)) => {
            let message = scrub_secrets(&raw, &url);
            record_sync_failure(&state.db, guild_id, actor, &message, &[]).await?;
            Ok(SyncOutcome {
                status: "error".into(),
                commit: None,
                changed: false,
                error: Some(message),
                issues: vec![],
            })
        }
        Err(FetchError::Invalid(issues)) => {
            let message = format!("Конфигурация не прошла проверку: ошибок — {}", issues.len());
            record_sync_failure(&state.db, guild_id, actor, &message, &issues).await?;
            Ok(SyncOutcome {
                status: "error".into(),
                commit: None,
                changed: false,
                error: Some(message),
                issues,
            })
        }
        Ok((commit, snapshot)) => {
            if guild.last_applied_commit.as_deref() == Some(commit.as_str())
                && guild.sync_status == "ok"
            {
                sqlx::query("UPDATE guilds SET last_synced_at=now() WHERE id=$1")
                    .bind(guild_id)
                    .execute(&state.db)
                    .await
                    .map_err(|e| db_err(e, "sync touch failed"))?;
                return Ok(SyncOutcome {
                    status: "ok".into(),
                    commit: Some(commit),
                    changed: false,
                    error: None,
                    issues: vec![],
                });
            }
            apply_synced_snapshot(state, &guild, &commit, &snapshot, actor).await?;
            Ok(SyncOutcome {
                status: "ok".into(),
                commit: Some(commit),
                changed: true,
                error: None,
                issues: vec![],
            })
        }
    }
}

/// Single-flight per guild: concurrent sync/webhook requests for the same
/// guild get 409 instead of racing on the same working directory.
pub async fn sync_guild(
    state: &AppState,
    guild_id: Uuid,
    actor: Option<Uuid>,
) -> Result<SyncOutcome, AppError> {
    {
        let mut in_flight = state.guild_sync_locks.lock().await;
        if !in_flight.insert(guild_id) {
            return Err(AppError::Conflict);
        }
    }
    let result = sync_guild_inner(state, guild_id, actor).await;
    state.guild_sync_locks.lock().await.remove(&guild_id);
    result
}

// ---------------------------------------------------------------------------
// Guild CRUD and config endpoints
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateGuildInput {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub git_remote_url: Option<String>,
    #[serde(default)]
    pub git_branch: Option<String>,
    #[serde(default)]
    pub config_path: Option<String>,
    #[serde(default)]
    pub webhook_secret: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateGuildResponse {
    pub guild: GuildDto,
    /// Returned once when the server generated the webhook secret.
    pub webhook_secret: Option<String>,
}

pub(crate) fn random_token(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut buf);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(buf)
}

fn clean_text(value: &str, max_chars: usize) -> Result<String, AppError> {
    let trimmed = value.trim();
    if trimmed.chars().count() > max_chars
        || trimmed.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return Err(AppError::BadRequest);
    }
    Ok(trimmed.to_string())
}

pub async fn create_guild(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateGuildInput>,
) -> Result<Json<CreateGuildResponse>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let name = clean_text(&input.name, 100)?;
    if name.is_empty() {
        return Err(AppError::BadRequest);
    }
    let description = clean_text(input.description.as_deref().unwrap_or(""), 500)?;
    let git_remote_url = input
        .git_remote_url
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string);
    if let Some(url) = &git_remote_url {
        validate_git_remote_url(url).map_err(|_| AppError::BadRequest)?;
    }
    let git_branch = input
        .git_branch
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("main")
        .to_string();
    validate_branch_name(&git_branch).map_err(|_| AppError::BadRequest)?;
    let config_path = input
        .config_path
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    validate_config_path(&config_path).map_err(|_| AppError::BadRequest)?;
    let (webhook_secret_stored, webhook_secret_returned) = match input.webhook_secret {
        Some(secret) if !secret.trim().is_empty() => {
            let secret = secret.trim();
            if secret.len() < 16 || secret.len() > 256 {
                return Err(AppError::BadRequest);
            }
            (Some(secret.to_string()), None)
        }
        _ => {
            let generated = hex::encode({
                let mut buf = [0u8; 32];
                rand::thread_rng().fill_bytes(&mut buf);
                buf
            });
            (Some(generated.clone()), Some(generated))
        }
    };
    let guild_id = Uuid::new_v4();
    let mut tx = state.db.begin().await.map_err(|e| db_err(e, "guild create tx"))?;
    sqlx::query(
        "INSERT INTO guilds (id, name, description, owner_id, git_remote_url, git_branch, config_path, webhook_secret) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(guild_id)
    .bind(&name)
    .bind(&description)
    .bind(user_id)
    .bind(&git_remote_url)
    .bind(&git_branch)
    .bind(&config_path)
    .bind(&webhook_secret_stored)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_err(e, "guild insert failed"))?;
    sqlx::query("INSERT INTO guild_members (guild_id, user_id) VALUES ($1,$2)")
        .bind(guild_id)
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_err(e, "guild owner membership failed"))?;
    sqlx::query(
        "INSERT INTO guild_roles (guild_id, key, name, color, position, permissions, managed_by_git) VALUES ($1,$2,'@everyone','#8A8D98',0,$3,FALSE)",
    )
    .bind(guild_id)
    .bind(EVERYONE_KEY)
    .bind(DEFAULT_EVERYONE_PERMISSIONS as i64)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_err(e, "everyone role insert failed"))?;
    audit_tx(&mut tx, guild_id, Some(user_id), "guild.created", serde_json::json!({ "name": name })).await?;
    tx.commit().await.map_err(|e| db_err(e, "guild create commit"))?;
    let guild = load_guild(&state.db, guild_id).await?;
    Ok(Json(CreateGuildResponse {
        guild: GuildDto::from(&guild),
        webhook_secret: webhook_secret_returned,
    }))
}

pub async fn list_guilds(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<GuildDto>>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let rows = sqlx::query(&format!(
        "SELECT {GUILD_COLS} FROM guilds g WHERE EXISTS (SELECT 1 FROM guild_members m WHERE m.guild_id=g.id AND m.user_id=$1) ORDER BY created_at ASC"
    ))
    .bind(user_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| db_err(e, "guild list failed"))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in &rows {
        out.push(GuildDto::from(&guild_from_row(row)?));
    }
    Ok(Json(out))
}

pub async fn get_guild(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
) -> Result<Json<GuildDto>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    if !is_member(&state.db, guild_id, user_id).await? {
        return Err(AppError::NotFound);
    }
    Ok(Json(GuildDto::from(&guild)))
}

pub async fn update_guild(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
    Json(input): Json<UpdateGuildInput>,
) -> Result<Json<GuildDto>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    require_perm(&state.db, &guild, user_id, perm_manage_guild()).await?;
    if let Some(name) = &input.name {
        let name = clean_text(name, 100)?;
        if name.is_empty() {
            return Err(AppError::BadRequest);
        }
        sqlx::query("UPDATE guilds SET name=$2 WHERE id=$1")
            .bind(guild_id).bind(&name).execute(&state.db).await
            .map_err(|e| db_err(e, "guild rename failed"))?;
    }
    if let Some(description) = &input.description {
        let description = clean_text(description, 500)?;
        sqlx::query("UPDATE guilds SET description=$2 WHERE id=$1")
            .bind(guild_id).bind(&description).execute(&state.db).await
            .map_err(|e| db_err(e, "guild description update failed"))?;
    }
    if let Some(url) = &input.git_remote_url {
        let url = url.trim();
        if url.is_empty() {
            sqlx::query("UPDATE guilds SET git_remote_url=NULL WHERE id=$1")
                .bind(guild_id).execute(&state.db).await
                .map_err(|e| db_err(e, "guild remote clear failed"))?;
        } else {
            validate_git_remote_url(url).map_err(|_| AppError::BadRequest)?;
            sqlx::query("UPDATE guilds SET git_remote_url=$2 WHERE id=$1")
                .bind(guild_id).bind(url).execute(&state.db).await
                .map_err(|e| db_err(e, "guild remote update failed"))?;
        }
    }
    if let Some(branch) = &input.git_branch {
        validate_branch_name(branch.trim()).map_err(|_| AppError::BadRequest)?;
        sqlx::query("UPDATE guilds SET git_branch=$2 WHERE id=$1")
            .bind(guild_id).bind(branch.trim()).execute(&state.db).await
            .map_err(|e| db_err(e, "guild branch update failed"))?;
    }
    if let Some(path) = &input.config_path {
        validate_config_path(path.trim()).map_err(|_| AppError::BadRequest)?;
        sqlx::query("UPDATE guilds SET config_path=$2 WHERE id=$1")
            .bind(guild_id).bind(path.trim()).execute(&state.db).await
            .map_err(|e| db_err(e, "guild config path update failed"))?;
    }
    let mut tx = state.db.begin().await.map_err(|e| db_err(e, "guild update audit tx"))?;
    audit_tx(&mut tx, guild_id, Some(user_id), "guild.updated", serde_json::json!({})).await?;
    tx.commit().await.map_err(|e| db_err(e, "guild update audit commit"))?;
    Ok(Json(GuildDto::from(&load_guild(&state.db, guild_id).await?)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateGuildInput {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub git_remote_url: Option<String>,
    #[serde(default)]
    pub git_branch: Option<String>,
    #[serde(default)]
    pub config_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidateConfigInput {
    pub guild_yaml: String,
    #[serde(default)]
    pub roles_yaml: Option<String>,
    #[serde(default)]
    pub channels_yaml: Option<String>,
    #[serde(default)]
    pub members_yaml: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidateConfigResponse {
    pub valid: bool,
    pub issues: Vec<ConfigIssue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<GuildSnapshot>,
}

fn validate_config_files(input: ValidateConfigInput) -> ValidateConfigResponse {
    let mut issues: Vec<ConfigIssue> = Vec::new();
    let check_size = |name: &str, text: &Option<String>, issues: &mut Vec<ConfigIssue>| {
        if let Some(text) = text {
            if text.len() > MAX_CONFIG_FILE_BYTES {
                issues.push(ConfigIssue::new(name, "", format!("файл больше {MAX_CONFIG_FILE_BYTES} байт")));
            }
        }
    };
    if input.guild_yaml.len() > MAX_CONFIG_FILE_BYTES {
        issues.push(ConfigIssue::new("guild.yaml", "", format!("файл больше {MAX_CONFIG_FILE_BYTES} байт")));
    }
    check_size("roles.yaml", &input.roles_yaml, &mut issues);
    check_size("channels.yaml", &input.channels_yaml, &mut issues);
    check_size("members.yaml", &input.members_yaml, &mut issues);
    if !issues.is_empty() {
        return ValidateConfigResponse { valid: false, issues, snapshot: None };
    }
    let files = ConfigFiles {
        guild_yaml: input.guild_yaml,
        roles_yaml: input.roles_yaml,
        channels_yaml: input.channels_yaml,
        members_yaml: input.members_yaml,
    };
    match guild_config::parse_and_validate(&files) {
        Ok(snapshot) => ValidateConfigResponse { valid: true, issues: vec![], snapshot: Some(snapshot) },
        Err(issues) => ValidateConfigResponse { valid: false, issues, snapshot: None },
    }
}

pub async fn validate_config(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
    Json(input): Json<ValidateConfigInput>,
) -> Result<Json<ValidateConfigResponse>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    require_perm(&state.db, &guild, user_id, perm_manage_guild()).await?;
    Ok(Json(validate_config_files(input)))
}

pub async fn sync_config(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
) -> Result<Json<SyncOutcome>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    require_perm(&state.db, &guild, user_id, perm_manage_guild()).await?;
    Ok(Json(sync_guild(&state, guild_id, Some(user_id)).await?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigStatus {
    pub guild_id: Uuid,
    pub sync_status: String,
    pub sync_error: Option<String>,
    pub last_applied_commit: Option<String>,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub active_revision_id: Option<Uuid>,
    pub role_assignment_mode: String,
    pub messages_enabled: bool,
    pub git_remote_url: Option<String>,
    pub git_branch: String,
    pub config_path: String,
    pub has_webhook_secret: bool,
}

pub async fn config_status(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
) -> Result<Json<ConfigStatus>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    if !is_member(&state.db, guild_id, user_id).await? {
        return Err(AppError::NotFound);
    }
    Ok(Json(ConfigStatus {
        guild_id,
        sync_status: guild.sync_status.clone(),
        sync_error: guild.sync_error.clone(),
        last_applied_commit: guild.last_applied_commit.clone(),
        last_synced_at: guild.last_synced_at,
        active_revision_id: guild.active_revision_id,
        role_assignment_mode: guild.role_assignment_mode.clone(),
        messages_enabled: GUILD_MESSAGES_ENABLED,
        git_remote_url: guild.git_remote_url.clone().filter(|url|validate_git_remote_url(url).is_ok()),
        git_branch: guild.git_branch.clone(),
        config_path: guild.config_path.clone(),
        has_webhook_secret: guild.webhook_secret.is_some(),
    }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionDto {
    pub id: Uuid,
    pub commit_sha: Option<String>,
    pub source: String,
    pub applied_at: DateTime<Utc>,
    pub applied_by: Option<Uuid>,
    pub guild_name: String,
    pub role_count: usize,
    pub channel_count: usize,
    pub is_active: bool,
}

pub async fn list_revisions(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
) -> Result<Json<Vec<RevisionDto>>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    if !is_member(&state.db, guild_id, user_id).await? {
        return Err(AppError::NotFound);
    }
    let rows = sqlx::query(
        "SELECT id, commit_sha, source, applied_at, applied_by, snapshot FROM guild_config_revisions WHERE guild_id=$1 ORDER BY applied_at DESC LIMIT 50",
    )
    .bind(guild_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| db_err(e, "revisions query failed"))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in &rows {
        let snapshot_value: serde_json::Value = row.try_get("snapshot").map_err(|_| AppError::Internal)?;
        let snapshot: GuildSnapshot = serde_json::from_value(snapshot_value).unwrap_or_default();
        let id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
        out.push(RevisionDto {
            id,
            commit_sha: row.try_get("commit_sha").map_err(|_| AppError::Internal)?,
            source: row.try_get("source").map_err(|_| AppError::Internal)?,
            applied_at: row.try_get("applied_at").map_err(|_| AppError::Internal)?,
            applied_by: row.try_get("applied_by").map_err(|_| AppError::Internal)?,
            guild_name: snapshot.guild.name,
            role_count: snapshot.roles.len(),
            channel_count: snapshot.channels.len(),
            is_active: guild.active_revision_id == Some(id),
        });
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackInput {
    pub revision_id: Uuid,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackResponse {
    pub status: String,
    pub revision_id: Uuid,
    pub source_commit: Option<String>,
    /// YAML files of the selected revision: apply them to the Git repository
    /// (revert or new commit). Git remains the source of truth.
    pub patch: std::collections::BTreeMap<String, String>,
}

pub async fn rollback_config(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
    Json(input): Json<RollbackInput>,
) -> Result<Json<RollbackResponse>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    require_perm(&state.db, &guild, user_id, perm_manage_guild()).await?;
    let row = sqlx::query(
        "SELECT commit_sha, snapshot FROM guild_config_revisions WHERE id=$1 AND guild_id=$2",
    )
    .bind(input.revision_id)
    .bind(guild_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| db_err(e, "revision load failed"))?
    .ok_or(AppError::NotFound)?;
    let commit_sha: Option<String> = row.try_get("commit_sha").map_err(|_| AppError::Internal)?;
    let snapshot_value: serde_json::Value = row.try_get("snapshot").map_err(|_| AppError::Internal)?;
    let snapshot: GuildSnapshot =
        serde_json::from_value(snapshot_value).map_err(|_| AppError::Internal)?;
    let patch = guild_config::snapshot_to_yaml(&snapshot);
    let mut tx = state.db.begin().await.map_err(|e| db_err(e, "rollback tx"))?;
    sqlx::query("UPDATE guilds SET sync_status='pending_merge', sync_error=$2 WHERE id=$1")
        .bind(guild_id)
        .bind("Откат подготовлен: примените патч в Git-репозитории (источник истины — Git)")
        .execute(&mut *tx)
        .await
        .map_err(|e| db_err(e, "rollback mark failed"))?;
    audit_tx(
        &mut tx,
        guild_id,
        Some(user_id),
        "config.rollback.prepared",
        serde_json::json!({ "revisionId": input.revision_id, "commit": commit_sha }),
    )
    .await?;
    tx.commit().await.map_err(|e| db_err(e, "rollback commit"))?;
    Ok(Json(RollbackResponse {
        status: "pending_merge".into(),
        revision_id: input.revision_id,
        source_commit: commit_sha,
        patch,
    }))
}

// ---------------------------------------------------------------------------
// Fork (config only)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForkInput {
    #[serde(default)]
    pub name: Option<String>,
}

pub async fn fork_guild(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
    body: Option<Json<ForkInput>>,
) -> Result<Json<GuildDto>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let source = load_guild(&state.db, guild_id).await?;
    if !is_member(&state.db, guild_id, user_id).await? {
        return Err(AppError::NotFound);
    }
    let input = body.map(|Json(v)| v).unwrap_or(ForkInput { name: None });
    let mut snapshot = snapshot_from_db(&state.db, &source).await?;
    let name = match input.name {
        Some(name) => {
            let name = clean_text(&name, 100)?;
            if name.is_empty() { return Err(AppError::BadRequest); }
            name
        }
        None => {
            let mut candidate: String = format!("{} (форк)", source.name);
            if candidate.chars().count() > 100 {
                candidate = candidate.chars().take(100).collect();
            }
            candidate
        }
    };
    snapshot.guild.name = name.clone();
    snapshot.members.clear();
    snapshot.members_managed = false;

    let new_id = Uuid::new_v4();
    let mut tx = state.db.begin().await.map_err(|e| db_err(e, "fork tx"))?;
    sqlx::query(
        "INSERT INTO guilds (id, name, description, owner_id) VALUES ($1,$2,$3,$4)",
    )
    .bind(new_id)
    .bind(&name)
    .bind(&source.description)
    .bind(user_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_err(e, "fork guild insert failed"))?;
    sqlx::query("INSERT INTO guild_members (guild_id, user_id) VALUES ($1,$2)")
        .bind(new_id)
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_err(e, "fork owner membership failed"))?;
    apply_snapshot_tx(&mut tx, new_id, &snapshot).await?;
    let revision_id = Uuid::new_v4();
    let snapshot_json = serde_json::to_value(&snapshot).map_err(|_| AppError::Internal)?;
    sqlx::query(
        "INSERT INTO guild_config_revisions (id, guild_id, commit_sha, snapshot, source, applied_by) VALUES ($1,$2,NULL,$3,'fork',$4)",
    )
    .bind(revision_id)
    .bind(new_id)
    .bind(snapshot_json)
    .bind(user_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| db_err(e, "fork revision insert failed"))?;
    sqlx::query("UPDATE guilds SET active_revision_id=$2 WHERE id=$1")
        .bind(new_id)
        .bind(revision_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_err(e, "fork revision link failed"))?;
    audit_tx(
        &mut tx,
        new_id,
        Some(user_id),
        "guild.forked",
        serde_json::json!({ "sourceGuildId": guild_id }),
    )
    .await?;
    tx.commit().await.map_err(|e| db_err(e, "fork commit"))?;
    Ok(Json(GuildDto::from(&load_guild(&state.db, new_id).await?)))
}

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookResponse {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub async fn webhook(
    State(state): State<AppState>,
    Path(guild_id): Path<Uuid>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<WebhookResponse>, AppError> {
    let guild = load_guild(&state.db, guild_id).await?;
    let secret = guild.webhook_secret.clone().ok_or(AppError::NotFound)?;
    let signature = headers
        .get("x-hub-signature-256")
        .and_then(|v| v.to_str().ok())
        .ok_or(AppError::Unauthorized)?;
    if !verify_webhook_signature(secret.as_bytes(), &body, signature) {
        return Err(AppError::Unauthorized);
    }
    let delivery_id = headers
        .get("x-github-delivery")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty() && v.len() <= 128)
        .ok_or(AppError::BadRequest)?
        .to_string();
    if let Some(event) = headers.get("x-github-event").and_then(|v| v.to_str().ok()) {
        if event != "push" {
            return Ok(Json(WebhookResponse { status: "ignored_event".into(), commit: None, error: None }));
        }
    }
    let inserted = sqlx::query(
        "INSERT INTO guild_webhook_deliveries (delivery_id, guild_id) VALUES ($1,$2) ON CONFLICT (delivery_id) DO NOTHING",
    )
    .bind(&delivery_id)
    .bind(guild_id)
    .execute(&state.db)
    .await
    .map_err(|e| db_err(e, "webhook delivery insert failed"))?;
    if inserted.rows_affected() == 0 {
        return Ok(Json(WebhookResponse { status: "duplicate".into(), commit: None, error: None }));
    }
    if let Ok(payload) = serde_json::from_slice::<serde_json::Value>(&body) {
        if let Some(reference) = payload.get("ref").and_then(|v| v.as_str()) {
            let expected = format!("refs/heads/{}", guild.git_branch);
            if reference != expected {
                return Ok(Json(WebhookResponse { status: "ignored_branch".into(), commit: None, error: None }));
            }
        }
    }
    match sync_guild(&state, guild_id, None).await {
        Ok(outcome) => Ok(Json(WebhookResponse {
            status: outcome.status,
            commit: outcome.commit,
            error: outcome.error,
        })),
        Err(AppError::Conflict) => Ok(Json(WebhookResponse {
            status: "sync_in_progress".into(),
            commit: None,
            error: None,
        })),
        Err(other) => Err(other),
    }
}

// ---------------------------------------------------------------------------
// Channels with effective permissions
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleView {
    pub key: String,
    pub name: String,
    pub color: String,
    pub position: i32,
    pub permissions: Vec<&'static str>,
    pub managed_by_git: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelView {
    pub key: String,
    pub name: String,
    #[serde(rename = "type")]
    pub channel_type: String,
    pub category: Option<String>,
    pub position: i32,
    pub topic: String,
    pub available: bool,
    pub permissions: Vec<&'static str>,
    pub permission_mask: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelsResponse {
    pub guild_id: Uuid,
    pub messages_enabled: bool,
    pub owner_id: Uuid,
    pub roles: Vec<RoleView>,
    pub categories: Vec<CategoryOut>,
    pub channels: Vec<ChannelView>,
}

pub async fn list_channels(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
) -> Result<Json<ChannelsResponse>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    let Some(base) = base_permissions(&state.db, &guild, user_id).await? else {
        return Err(AppError::NotFound);
    };
    let is_owner = guild.owner_id == user_id;

    let role_rows = sqlx::query(
        "SELECT key, name, color, position, permissions, managed_by_git FROM guild_roles WHERE guild_id=$1 ORDER BY position DESC, key ASC",
    )
    .bind(guild_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| db_err(e, "roles query failed"))?;
    let mut roles: Vec<RoleView> = Vec::new();
    let mut everyone_mask = DEFAULT_EVERYONE_PERMISSIONS;
    let mut role_masks: Vec<u64> = Vec::new();
    for row in &role_rows {
        let key: String = row.try_get("key").map_err(|_| AppError::Internal)?;
        let permissions: i64 = row.try_get("permissions").map_err(|_| AppError::Internal)?;
        if key == EVERYONE_KEY {
            everyone_mask = permissions as u64;
        }
        roles.push(RoleView {
            key,
            name: row.try_get("name").map_err(|_| AppError::Internal)?,
            color: row.try_get("color").map_err(|_| AppError::Internal)?,
            position: row.try_get("position").map_err(|_| AppError::Internal)?,
            permissions: guild_config::permission_names(permissions as u64),
            managed_by_git: row.try_get("managed_by_git").map_err(|_| AppError::Internal)?,
        });
    }
    let assigned: Vec<i64> = sqlx::query_scalar(
        "SELECT r.permissions FROM guild_member_roles mr JOIN guild_roles r ON r.guild_id=mr.guild_id AND r.key=mr.role_key WHERE mr.guild_id=$1 AND mr.user_id=$2",
    )
    .bind(guild_id)
    .bind(user_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| db_err(e, "member role masks failed"))?;
    for value in assigned {
        role_masks.push(value as u64);
    }

    let category_rows = sqlx::query(
        "SELECT key, name, position FROM guild_categories WHERE guild_id=$1 ORDER BY position ASC, key ASC",
    )
    .bind(guild_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| db_err(e, "categories query failed"))?;
    let mut categories = Vec::new();
    for row in &category_rows {
        categories.push(CategoryOut {
            key: row.try_get("key").map_err(|_| AppError::Internal)?,
            name: row.try_get("name").map_err(|_| AppError::Internal)?,
            position: row.try_get("position").map_err(|_| AppError::Internal)?,
        });
    }
    let overwrite_rows = sqlx::query(
        "SELECT channel_key, role_key, allow, deny FROM guild_channel_overwrites WHERE guild_id=$1",
    )
    .bind(guild_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| db_err(e, "overwrites query failed"))?;
    let mut overwrites: Vec<(String, String, u64, u64)> = Vec::new();
    for row in &overwrite_rows {
        overwrites.push((
            row.try_get("channel_key").map_err(|_| AppError::Internal)?,
            row.try_get("role_key").map_err(|_| AppError::Internal)?,
            row.try_get::<i64, _>("allow").map_err(|_| AppError::Internal)? as u64,
            row.try_get::<i64, _>("deny").map_err(|_| AppError::Internal)? as u64,
        ));
    }
    let channel_rows = sqlx::query(
        "SELECT key, name, type, category, position, topic FROM guild_channels WHERE guild_id=$1 AND archived_at IS NULL ORDER BY position ASC, key ASC",
    )
    .bind(guild_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| db_err(e, "channels query failed"))?;
    let mut channels = Vec::new();
    for row in &channel_rows {
        let key: String = row.try_get("key").map_err(|_| AppError::Internal)?;
        let channel_type: String = row.try_get("type").map_err(|_| AppError::Internal)?;
        let channel_overwrites: Vec<(String, u64, u64)> = overwrites
            .iter()
            .filter(|(ck, _, _, _)| *ck == key)
            .map(|(_, role, allow, deny)| (role.clone(), *allow, *deny))
            .collect();
        let mask = guild_config::effective_permissions(
            is_owner,
            everyone_mask,
            &role_masks,
            &channel_overwrites,
        );
        if !is_owner && mask & perm_view_channel() == 0 {
            continue;
        }
        channels.push(ChannelView {
            available: channel_type != "voice",
            permissions: guild_config::permission_names(mask),
            permission_mask: mask,
            key,
            name: row.try_get("name").map_err(|_| AppError::Internal)?,
            channel_type,
            category: row.try_get("category").map_err(|_| AppError::Internal)?,
            position: row.try_get("position").map_err(|_| AppError::Internal)?,
            topic: row.try_get("topic").map_err(|_| AppError::Internal)?,
        });
    }
    let _ = base;
    Ok(Json(ChannelsResponse {
        guild_id,
        messages_enabled: GUILD_MESSAGES_ENABLED,
        owner_id: guild.owner_id,
        roles,
        categories,
        channels,
    }))
}

/// Guild text messaging stays disabled: no plaintext guild messages are
/// accepted or stored until group E2EE (sender keys / MLS) exists.
pub async fn messages_disabled() -> Result<Json<serde_json::Value>, AppError> {
    Ok(Json(serde_json::json!({
        "error": "guild_messages_disabled",
        "reason": "group_e2ee_not_implemented",
        "messagesEnabled": GUILD_MESSAGES_ENABLED
    })))
}

// ---------------------------------------------------------------------------
// Members, roles, invites, audit
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberDto {
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub joined_at: DateTime<Utc>,
    pub nickname: Option<String>,
    pub roles: Vec<String>,
    pub is_owner: bool,
}

pub async fn list_members(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
) -> Result<Json<Vec<MemberDto>>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    if !is_member(&state.db, guild_id, user_id).await? {
        return Err(AppError::NotFound);
    }
    let rows = sqlx::query(
        "SELECT m.user_id, u.username, u.display_name, m.joined_at, m.nickname, COALESCE((SELECT array_agg(mr.role_key ORDER BY mr.role_key) FROM guild_member_roles mr WHERE mr.guild_id=m.guild_id AND mr.user_id=m.user_id), '{}') AS roles FROM guild_members m JOIN users u ON u.id=m.user_id WHERE m.guild_id=$1 ORDER BY m.joined_at ASC",
    )
    .bind(guild_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| db_err(e, "members query failed"))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in &rows {
        let member_id: Uuid = row.try_get("user_id").map_err(|_| AppError::Internal)?;
        out.push(MemberDto {
            user_id: member_id,
            username: row.try_get("username").map_err(|_| AppError::Internal)?,
            display_name: row.try_get("display_name").map_err(|_| AppError::Internal)?,
            joined_at: row.try_get("joined_at").map_err(|_| AppError::Internal)?,
            nickname: row.try_get("nickname").map_err(|_| AppError::Internal)?,
            roles: row.try_get("roles").map_err(|_| AppError::Internal)?,
            is_owner: guild.owner_id == member_id,
        });
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInviteInput {
    #[serde(default)]
    pub expires_in_seconds: Option<i64>,
    #[serde(default)]
    pub max_uses: Option<i32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteResponse {
    pub code: String,
    pub expires_at: Option<DateTime<Utc>>,
    pub max_uses: i32,
}

pub async fn create_invite(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
    body: Option<Json<CreateInviteInput>>,
) -> Result<Json<InviteResponse>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    require_perm(&state.db, &guild, user_id, perm_create_invites()).await?;
    let input = body.map(|Json(v)| v).unwrap_or(CreateInviteInput { expires_in_seconds: None, max_uses: None });
    let max_uses = input.max_uses.unwrap_or(1);
    if !(1..=100).contains(&max_uses) {
        return Err(AppError::BadRequest);
    }
    let ttl = input.expires_in_seconds.unwrap_or(7 * 24 * 3600);
    if !(60..=30 * 24 * 3600).contains(&ttl) {
        return Err(AppError::BadRequest);
    }
    let code = random_token(24);
    let code_hash = sha256_hex(code.as_bytes());
    let expires_at: DateTime<Utc> = sqlx::query_scalar(
        "INSERT INTO guild_invites (id, guild_id, code_hash, created_by, expires_at, max_uses) VALUES ($1,$2,$3,$4, now() + make_interval(secs => $5), $6) RETURNING expires_at",
    )
    .bind(Uuid::new_v4())
    .bind(guild_id)
    .bind(&code_hash)
    .bind(user_id)
    .bind(ttl as f64)
    .bind(max_uses)
    .fetch_one(&state.db)
    .await
    .map_err(|e| db_err(e, "invite insert failed"))?;
    let mut tx = state.db.begin().await.map_err(|e| db_err(e, "invite audit tx"))?;
    audit_tx(&mut tx, guild_id, Some(user_id), "invite.created", serde_json::json!({ "maxUses": max_uses })).await?;
    tx.commit().await.map_err(|e| db_err(e, "invite audit commit"))?;
    Ok(Json(InviteResponse { code, expires_at: Some(expires_at), max_uses }))
}

pub async fn join_invite(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(code): Path<String>,
) -> Result<Json<GuildDto>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    if code.is_empty() || code.len() > 128 {
        return Err(AppError::NotFound);
    }
    let code_hash = sha256_hex(code.as_bytes());
    let mut tx = state.db.begin().await.map_err(|e| db_err(e, "join tx"))?;
    let row = sqlx::query(
        "SELECT id, guild_id, expires_at, max_uses, uses FROM guild_invites WHERE code_hash=$1 FOR UPDATE",
    )
    .bind(&code_hash)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| db_err(e, "invite lookup failed"))?
    .ok_or(AppError::NotFound)?;
    let invite_id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
    let guild_id: Uuid = row.try_get("guild_id").map_err(|_| AppError::Internal)?;
    let expires_at: Option<DateTime<Utc>> = row.try_get("expires_at").map_err(|_| AppError::Internal)?;
    let max_uses: i32 = row.try_get("max_uses").map_err(|_| AppError::Internal)?;
    let uses: i32 = row.try_get("uses").map_err(|_| AppError::Internal)?;
    if let Some(expires_at) = expires_at {
        if expires_at <= Utc::now() {
            return Err(AppError::BadRequest);
        }
    }
    if uses >= max_uses {
        return Err(AppError::BadRequest);
    }
    let inserted = sqlx::query("INSERT INTO guild_members (guild_id, user_id) VALUES ($1,$2) ON CONFLICT (guild_id, user_id) DO NOTHING")
        .bind(guild_id)
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_err(e, "member insert failed"))?;
    sqlx::query("UPDATE guild_invites SET uses=uses+1 WHERE id=$1")
        .bind(invite_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_err(e, "invite uses update failed"))?;
    if inserted.rows_affected() > 0 {
        audit_tx(&mut tx, guild_id, Some(user_id), "member.joined", serde_json::json!({ "via": "invite" })).await?;
    }
    tx.commit().await.map_err(|e| db_err(e, "join commit"))?;
    Ok(Json(GuildDto::from(&load_guild(&state.db, guild_id).await?)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetMemberRolesInput {
    pub role_keys: Vec<String>,
}

async fn top_role_position(db: &PgPool, guild_id: Uuid, user_id: Uuid) -> Result<i32, AppError> {
    let value: Option<i32> = sqlx::query_scalar(
        "SELECT MAX(r.position) FROM guild_member_roles mr JOIN guild_roles r ON r.guild_id=mr.guild_id AND r.key=mr.role_key WHERE mr.guild_id=$1 AND mr.user_id=$2",
    )
    .bind(guild_id)
    .bind(user_id)
    .fetch_one(db)
    .await
    .map_err(|e| db_err(e, "top role query failed"))?;
    Ok(value.unwrap_or(i32::MIN))
}

pub async fn set_member_roles(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((guild_id, target_user_id)): Path<(Uuid, Uuid)>,
    Json(input): Json<SetMemberRolesInput>,
) -> Result<Json<Vec<String>>, AppError> {
    let actor_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    require_perm(&state.db, &guild, actor_id, perm_manage_roles()).await?;
    if guild.role_assignment_mode == "git" {
        // members.yaml is the source of truth for role assignment.
        return Err(AppError::Conflict);
    }
    if !is_member(&state.db, guild_id, target_user_id).await? {
        return Err(AppError::NotFound);
    }
    if input.role_keys.len() > 64 {
        return Err(AppError::BadRequest);
    }
    let actor_is_owner = guild.owner_id == actor_id;
    let actor_top = top_role_position(&state.db, guild_id, actor_id).await?;
    let target_top = top_role_position(&state.db, guild_id, target_user_id).await?;
    if !actor_is_owner {
        if guild.owner_id == target_user_id {
            return Err(AppError::Forbidden);
        }
        if target_top >= actor_top {
            return Err(AppError::Forbidden);
        }
    }
    let mut unique: Vec<String> = input.role_keys.into_iter().map(|k| k.trim().to_string()).collect();
    unique.sort();
    unique.dedup();
    let mut validated: Vec<(String, i32)> = Vec::new();
    for key in &unique {
        if key == EVERYONE_KEY {
            return Err(AppError::BadRequest);
        }
        let position: Option<i32> = sqlx::query_scalar(
            "SELECT position FROM guild_roles WHERE guild_id=$1 AND key=$2",
        )
        .bind(guild_id)
        .bind(key)
        .fetch_optional(&state.db)
        .await
        .map_err(|e| db_err(e, "role lookup failed"))?;
        let position = position.ok_or(AppError::BadRequest)?;
        if !guild_config::can_assign_role(actor_is_owner, actor_top, position) {
            return Err(AppError::Forbidden);
        }
        validated.push((key.clone(), position));
    }
    let mut tx = state.db.begin().await.map_err(|e| db_err(e, "roles tx"))?;
    sqlx::query("DELETE FROM guild_member_roles WHERE guild_id=$1 AND user_id=$2 AND source='db'")
        .bind(guild_id)
        .bind(target_user_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| db_err(e, "member role reset failed"))?;
    for (key, _) in &validated {
        sqlx::query("INSERT INTO guild_member_roles (guild_id, user_id, role_key, source) VALUES ($1,$2,$3,'db') ON CONFLICT (guild_id, user_id, role_key) DO NOTHING")
            .bind(guild_id)
            .bind(target_user_id)
            .bind(key)
            .execute(&mut *tx)
            .await
            .map_err(|e| db_err(e, "member role insert failed"))?;
    }
    audit_tx(
        &mut tx,
        guild_id,
        Some(actor_id),
        "member.roles.updated",
        serde_json::json!({ "userId": target_user_id, "roles": validated.iter().map(|(k, _)| k.clone()).collect::<Vec<_>>() }),
    )
    .await?;
    tx.commit().await.map_err(|e| db_err(e, "roles commit"))?;
    Ok(Json(unique))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEventDto {
    pub id: Uuid,
    pub actor_id: Option<Uuid>,
    pub action: String,
    pub detail: serde_json::Value,
    pub created_at: DateTime<Utc>,
}

pub async fn list_audit(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(guild_id): Path<Uuid>,
) -> Result<Json<Vec<AuditEventDto>>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let guild = load_guild(&state.db, guild_id).await?;
    require_perm(&state.db, &guild, user_id, perm_manage_guild()).await?;
    let rows = sqlx::query(
        "SELECT id, actor_id, action, detail, created_at FROM guild_audit_events WHERE guild_id=$1 ORDER BY created_at DESC LIMIT 100",
    )
    .bind(guild_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| db_err(e, "audit query failed"))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in &rows {
        out.push(AuditEventDto {
            id: row.try_get("id").map_err(|_| AppError::Internal)?,
            actor_id: row.try_get("actor_id").map_err(|_| AppError::Internal)?,
            action: row.try_get("action").map_err(|_| AppError::Internal)?,
            detail: row.try_get("detail").map_err(|_| AppError::Internal)?,
            created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        });
    }
    Ok(Json(out))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_url_validation() {
        assert!(validate_git_remote_url("https://github.com/org/repo.git").is_ok());
        assert!(validate_git_remote_url("ssh://git@github.com/org/repo.git").is_err());
        assert!(validate_git_remote_url("git@github.com:org/repo.git").is_err());
        assert!(validate_git_remote_url("file:///C:/repos/bare.git").is_err());
        assert!(validate_git_remote_url("http://example.com/repo.git").is_err());
        assert!(validate_git_remote_url("ext::sh -c whoami").is_err());
        assert!(validate_git_remote_url("--upload-pack=evil").is_err());
        assert!(validate_git_remote_url("https://untrusted.invalid/repo.git").is_err());
        assert!(validate_git_remote_url("https://github.com@127.0.0.1/repo.git").is_err());
        assert!(validate_git_remote_url("https://user:token@github.com/repo.git").is_err());
        assert!(validate_git_remote_url("https://github.com:444/repo.git").is_err());
        assert!(validate_git_remote_url("https://github.com.evil.invalid/repo.git").is_err());
        for ip in ["127.0.0.1","10.0.0.1","172.16.0.1","192.168.1.1","169.254.1.1","100.64.1.1","198.18.1.1","::1","fc00::1","fe80::1","::ffff:127.0.0.1"]{assert!(!public_git_ip(ip.parse().unwrap()),"{ip}");}
        assert!(public_git_ip("8.8.8.8".parse().unwrap()));
        assert!(public_git_ip("2606:4700:4700::1111".parse().unwrap()));
        assert!(validate_git_remote_url("https://").is_err());
        assert!(validate_git_remote_url("https://example.com/a b").is_err());
        assert!(validate_git_remote_url("").is_err());
    }

    #[test]
    fn branch_and_config_path_validation() {
        assert!(validate_branch_name("main").is_ok());
        assert!(validate_branch_name("release/0.3").is_ok());
        assert!(validate_branch_name("-main").is_err());
        assert!(validate_branch_name("a..b").is_err());
        assert!(validate_branch_name("main.lock").is_err());
        assert!(validate_branch_name("main; rm -rf").is_err());
        assert!(validate_branch_name("").is_err());
        assert!(validate_config_path("").is_ok());
        assert!(validate_config_path("guilds/main").is_ok());
        assert!(validate_config_path("../outside").is_err());
        assert!(validate_config_path("/etc").is_err());
        assert!(validate_config_path("a\\b").is_err());
        assert!(validate_config_path("C:/x").is_err());
        assert!(validate_config_path("a//b").is_err());
    }

    #[test]
    fn webhook_signature_verification() {
        let secret = b"super-secret-webhook-key";
        let body = br#"{"ref":"refs/heads/main"}"#;
        let signature = format!("sha256={}", hmac_sha256_hex(secret, body));
        assert!(verify_webhook_signature(secret, body, &signature));
        assert!(!verify_webhook_signature(secret, br#"{"ref":"refs/heads/main"} "#, &signature));
        assert!(!verify_webhook_signature(b"other-secret", body, &signature));
        assert!(!verify_webhook_signature(secret, body, &signature[7..]));
        assert!(!verify_webhook_signature(secret, body, "sha256=zzzz"));
    }

    #[test]
    fn scrub_removes_remote_and_credentials() {
        let url = "https://user:ghp_secret@github.com/org/repo.git";
        let message = format!("fatal: unable to access '{url}': Could not resolve host");
        let scrubbed = scrub_secrets(&message, url);
        assert!(!scrubbed.contains("ghp_secret"));
        assert!(!scrubbed.contains("github.com/org/repo.git"));
        assert!(scrubbed.contains("<remote>"));
        let other = "fatal: Authentication failed for 'https://token123@example.com/x.git/'";
        let scrubbed = scrub_secrets(other, "https://example.com/other.git");
        assert!(!scrubbed.contains("token123"));
    }

    #[test]
    fn constant_time_compare() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }

    /// End-to-end Git sync against a local bare repository: clone, parse,
    /// invalid-config rejection, incremental fetch and idempotent commit id.
    #[tokio::test]
    async fn git_sync_with_local_bare_repository() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("guild-sync-test")
            .join(Uuid::new_v4().to_string());
        let work = root.join("work");
        let bare = root.join("bare.git");
        let mirror = root.join("mirror");
        std::fs::create_dir_all(&work).unwrap();

        let run = |dir: &FsPath, args: &[&str]| -> String {
            let output = std::process::Command::new("git")
                .arg("-C")
                .arg(dir)
                .args(args)
                .env("GIT_AUTHOR_NAME", "test")
                .env("GIT_AUTHOR_EMAIL", "test@example.com")
                .env("GIT_COMMITTER_NAME", "test")
                .env("GIT_COMMITTER_EMAIL", "test@example.com")
                .output()
                .expect("git must be installed");
            assert!(
                output.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8_lossy(&output.stdout).trim().to_string()
        };
        run(&work, &["init", "-q", "-b", "main"]);
        std::fs::write(work.join("guild.yaml"), "version: 1\nname: \"Test Guild\"\ndescription: \"d\"\n").unwrap();
        std::fs::write(
            work.join("roles.yaml"),
            "version: 1\nroles:\n  - key: mod\n    name: Mod\n    color: \"#FF7A45\"\n    position: 10\n    permissions: [view_channel, manage_messages]\n",
        )
        .unwrap();
        std::fs::write(
            work.join("channels.yaml"),
            "version: 1\nchannels:\n  - key: general\n    name: general\n    type: text\n    position: 1\n",
        )
        .unwrap();
        run(&work, &["add", "."]);
        run(&work, &["commit", "-q", "-m", "initial"]);
        let first_commit = run(&work, &["rev-parse", "HEAD"]);

        let bare_s = bare.to_string_lossy().to_string();
        let work_s = work.to_string_lossy().to_string();
        let out = std::process::Command::new("git")
            .args(["clone", "-q", "--bare", &work_s, &bare_s])
            .output()
            .unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let url = format!("file:///{}", bare_s.replace('\\', "/"));

        let (commit, snapshot) = fetch_snapshot(&url, "main", "", &mirror).await.ok().expect("sync must succeed");
        assert_eq!(commit, first_commit);
        assert_eq!(snapshot.guild.name, "Test Guild");
        assert_eq!(snapshot.channels.len(), 1);
        assert!(snapshot.roles.iter().any(|r| r.key == "everyone"));
        assert!(snapshot.roles.iter().any(|r| r.key == "mod"));

        // Incremental fetch picks up a new commit in the same mirror directory.
        std::fs::write(
            work.join("guild.yaml"),
            "version: 1\nname: \"Test Guild 2\"\ndescription: \"d\"\n",
        )
        .unwrap();
        run(&work, &["commit", "-q", "-am", "rename"]);
        let second_commit = run(&work, &["rev-parse", "HEAD"]);
        run(&work, &["push", "-q", &bare_s, "main"]);
        let (commit2, snapshot2) = fetch_snapshot(&url, "main", "", &mirror).await.ok().expect("second sync must succeed");
        assert_eq!(commit2, second_commit);
        assert_eq!(snapshot2.guild.name, "Test Guild 2");

        // Unknown YAML field is rejected and the mirror stays on last commit.
        std::fs::write(
            work.join("guild.yaml"),
            "version: 1\nname: \"Bad\"\ndescription: \"d\"\nunknown_field: 1\n",
        )
        .unwrap();
        run(&work, &["commit", "-q", "-am", "bad"]);
        run(&work, &["push", "-q", &bare_s, "main"]);
        let invalid = fetch_snapshot(&url, "main", "", &mirror).await;
        assert!(matches!(invalid, Err(FetchError::Invalid(_))));

        let _ = std::fs::remove_dir_all(&root);
    }
}
