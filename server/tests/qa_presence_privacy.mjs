// Isolated SQL transition fixture (Node 24, built-in SQLite; no server or users).
// Runs the actual portable SQL CASE/RETURNING statements from the Rust routes
// against deterministic in-memory data. Rust unit tests cover the visibility
// projection. A real PostgreSQL/API run remains a separate integration gate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const read = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');
const presence = read('routes/presence.rs'), auth = read('routes/auth.rs'), ws = read('routes/ws.rs'), dbSource = read('db.rs');
const query = (source, pattern) => {
  const matches = [...source.matchAll(/"((?:SELECT|UPDATE) [^"\r\n]+)"/g)].map(m=>m[1]).filter(sql=>pattern.test(sql));
  assert.equal(matches.length, 1, String(pattern));
  return matches[0];
};
const connect = query(presence, /^UPDATE users SET status = CASE/);
const disconnect = query(presence, /^UPDATE users SET status='offline', last_seen_at=CASE/);
const revoke = query(presence, /^UPDATE users SET status=CASE/);
const change = query(presence, /^UPDATE users SET status_preference=/);
const list = query(presence, /^SELECT u\.id,u\.status,u\.last_seen_at,/);
const publicProfile = query(auth, /^SELECT id, username, display_name, bio, show_bio, status, last_seen_at,/);
const eventPrivacy = query(ws, /^SELECT u\.status_preference,u\.show_last_seen FROM users/);
const reset = query(dbSource, /^UPDATE users SET status='offline'/);
let now = 100;
const db = new DatabaseSync(':memory:');
db.function('now', () => now);
db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, display_name TEXT, bio TEXT DEFAULT '', show_bio INTEGER DEFAULT 1, status TEXT, status_preference TEXT, last_seen_at INTEGER, show_last_seen INTEGER, updated_at INTEGER, created_at INTEGER DEFAULT 1);
CREATE TABLE presence_connections (id TEXT DEFAULT 'socket-1', user_id TEXT);
CREATE TABLE conversation_members (conversation_id TEXT, user_id TEXT);
INSERT INTO users (id,username,display_name,status,status_preference,last_seen_at,show_last_seen) VALUES ('alice','alice','Alice','offline','online',50,1), ('bob','bob','Bob','offline','online',10,1), ('other','other','Other','offline','online',20,1);
INSERT INTO conversation_members VALUES ('dm','alice'),('dm','bob');`);
const one = (sql, ...args) => db.prepare(sql).get(Object.fromEntries(args.map((a,i)=>['$'+(i+1),a])));
const member = () => db.prepare("SELECT status,status_preference,last_seen_at,show_last_seen FROM users WHERE id='alice'").get();
const row = () => one(publicProfile, 'alice');
const visible = r => r.show_last_seen && r.status_preference !== 'offline' ? r.last_seen_at : null;
const expect = (seen,status,preference,toggle=1) => {const r=member();assert.equal(r.last_seen_at,seen);assert.equal(r.status,status);assert.equal(r.status_preference,preference);assert.equal(r.show_last_seen,toggle);};
const expectPublic = expected => {const p=row(),l=one(list,'bob'),e=one(eventPrivacy,'bob','alice');assert.equal(p.id,'alice');assert.equal(l.id,'alice');assert.equal(visible(p),expected);assert.equal(visible(l),expected);assert.equal(e.status_preference,p.status_preference);assert.equal(e.show_last_seen,p.show_last_seen);assert.equal(one(eventPrivacy,'other','alice'),undefined);};
expect(50,'offline','online');expectPublic(50);
db.exec("INSERT INTO presence_connections (user_id) VALUES ('alice')");one(connect,'alice');expect(50,'online','online');
now=200;one(change,'alice','offline');expect(200,'offline','offline');expectPublic(null);
now=300;one(change,'alice','offline');expect(200,'offline','offline');expectPublic(null);
db.exec("DELETE FROM presence_connections WHERE user_id='alice'");now=400;one(disconnect,'alice');expect(200,'offline','offline');expectPublic(null);
db.exec("INSERT INTO presence_connections (user_id) VALUES ('alice')");now=500;one(connect,'alice');expect(200,'offline','offline');expectPublic(null);
db.exec("DELETE FROM presence_connections WHERE user_id='alice'");now=600;one(revoke,'alice');expect(200,'offline','offline');expectPublic(null);
// An inconsistent stale status must not advance invisible last-seen on restart.
db.exec("UPDATE users SET status='online' WHERE id='alice'");now=650;db.exec(reset);expect(200,'offline','offline');expectPublic(null);
now=700;one(change,'alice','online');expect(200,'offline','online');expectPublic(200);
// A revoked hidden socket's late close must not be a new visible disconnect.
now=701;
const stale = db.prepare('DELETE FROM presence_connections WHERE id=$1 AND user_id=$2').run({$1:'socket-1',$2:'alice'});
assert.equal(stale.changes,0);
assert.match(presence, /if removed\.rows_affected\(\) == 0\s*\{\s*tx\.commit\(\)\.await\?;\s*return Ok\(\(\)\);/);
expect(200,'offline','online');expectPublic(200);
db.exec("INSERT INTO presence_connections (user_id) VALUES ('alice')");one(connect,'alice');one(change,'alice','dnd');expect(200,'dnd','dnd');expectPublic(200);
db.exec("DELETE FROM presence_connections WHERE user_id='alice'");now=800;one(disconnect,'alice');expect(800,'offline','dnd');expectPublic(800);
// Ordinary offline behavior and profile toggle remain unchanged.
now=900;one(change,'alice','online');expect(900,'offline','online');expectPublic(900);
db.exec("UPDATE users SET show_last_seen=0 WHERE id='alice'");now=1000;one(change,'alice','offline');expect(900,'offline','offline',0);expectPublic(null);
now=1100;one(change,'alice','dnd');expect(900,'offline','dnd',0);expectPublic(null);
db.exec("UPDATE users SET show_last_seen=1 WHERE id='alice'");expectPublic(900);
// Visible logout/restart still update the last-seen timestamp.
now=1200;one(revoke,'alice');expect(1200,'offline','dnd');expectPublic(1200);
db.exec("INSERT INTO presence_connections (user_id) VALUES ('alice')");one(connect,'alice');now=1300;db.exec(reset);expect(1300,'offline','dnd');expectPublic(1300);
db.close();console.log('PASS actual presence SQL: ordinary offline/DND, invisible enter/repeat/socket/revoke/reset/exit, original toggle, public/profile/list/current event privacy');