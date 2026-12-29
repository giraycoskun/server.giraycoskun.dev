import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  randomUUID,
  randomBytes,
  scrypt,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import { emptyConfig, migrateCategories, migrateMonitoring, migrateNetworks, migrateSettings } from "../data/catalog.ts";
import type { ConfigRecord, DashboardConfig } from "../data/catalog.ts";

const deriveKey = promisify(scrypt);
export const tokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
// Persistent admin sessions survive browser restarts; logout and password
// changes still revoke them immediately.
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export class Store {
  db: DatabaseSync;

  constructor(path: string, name = "Server") {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    const version = this.db.prepare("PRAGMA user_version").get()?.user_version;
    if (version !== 0 && version !== 1 && version !== 2)
      throw new Error(
        "Unsupported database schema; restore a compatible backup.",
      );
    if (version === 0) {
      this.db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE config (id INTEGER PRIMARY KEY CHECK(id=1), instance_id TEXT NOT NULL, revision INTEGER NOT NULL, content TEXT NOT NULL);
        CREATE TABLE admin (id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, hash TEXT NOT NULL);
        CREATE TABLE sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
        CREATE TABLE history (revision INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, summary TEXT NOT NULL);
        PRAGMA user_version=1;
        COMMIT;`);
    }
    if (version < 2) {
      this.db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE icons (name TEXT PRIMARY KEY, mime TEXT NOT NULL, content BLOB NOT NULL, created_at TEXT NOT NULL);
        PRAGMA user_version=2;
        COMMIT;`);
    }
    this.db
      .prepare("INSERT OR IGNORE INTO config VALUES (1, ?, 1, ?)")
      .run(randomUUID(), JSON.stringify(emptyConfig(name)));
  }

  read(): ConfigRecord {
    const row = this.db.prepare("SELECT * FROM config WHERE id=1").get()!;
    return {
      instanceId: row.instance_id as string,
      revision: row.revision as number,
      config: migrateMonitoring(
        migrateSettings(
          migrateNetworks(
            migrateCategories(JSON.parse(row.content as string)),
          ),
        ),
      ),
    };
  }

  save(
    config: DashboardConfig,
    revision: number,
    summary: string,
  ): ConfigRecord | null {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.db
        .prepare(
          "UPDATE config SET content=?, revision=revision+1 WHERE id=1 AND revision=?",
        )
        .run(JSON.stringify(config), revision);
      if (!result.changes) {
        this.db.exec("ROLLBACK");
        return null;
      }
      this.db
        .prepare("INSERT INTO history VALUES (?, ?, 'admin', ?)")
        .run(revision + 1, new Date().toISOString(), summary);
      this.db.exec("COMMIT");
      return this.read();
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  hasAdmin() {
    return Boolean(this.db.prepare("SELECT id FROM admin").get());
  }

  async setPassword(password: string) {
    if (password.length < 14 || password.length > 1024)
      throw new Error("Use a password between 14 and 1024 characters.");
    const salt = randomBytes(32).toString("hex");
    const hash = ((await deriveKey(password, salt, 64)) as Buffer).toString(
      "hex",
    );
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("INSERT OR REPLACE INTO admin VALUES (1, ?, ?)")
        .run(salt, hash);
      this.db.exec("DELETE FROM sessions; COMMIT;");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async checkPassword(password: string) {
    const row = this.db
      .prepare("SELECT salt, hash FROM admin WHERE id=1")
      .get();
    if (!row) return false;
    const actual = (await deriveKey(
      password,
      row.salt as string,
      64,
    )) as Buffer;
    return timingSafeEqual(actual, Buffer.from(row.hash as string, "hex"));
  }

  newSession() {
    this.db.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now());
    const token = randomBytes(32).toString("hex");
    this.db
      .prepare("INSERT INTO sessions VALUES (?, ?)")
      .run(tokenHash(token), Date.now() + SESSION_TTL_MS);
    return token;
  }

  authenticated(token: string) {
    return Boolean(
      this.db
        .prepare("SELECT hash FROM sessions WHERE hash=? AND expires>?")
        .get(tokenHash(token), Date.now()),
    );
  }

  logout(token: string) {
    this.db.prepare("DELETE FROM sessions WHERE hash=?").run(tokenHash(token));
  }
  addIcon(name: string, mime: string, content: Buffer) {
    this.db
      .prepare("INSERT INTO icons VALUES (?, ?, ?, ?)")
      .run(name, mime, content, new Date().toISOString());
  }
  getIcon(name: string) {
    const row = this.db
      .prepare("SELECT mime, content FROM icons WHERE name=?")
      .get(name);
    if (!row) return null;
    return {
      mime: row.mime as string,
      content: Buffer.from(row.content as Uint8Array),
    };
  }
  iconNames() {
    return this.db
      .prepare("SELECT name FROM icons ORDER BY name")
      .all()
      .map((row) => row.name as string);
  }
  hasIcon(name: string) {
    return Boolean(
      this.db.prepare("SELECT name FROM icons WHERE name=?").get(name),
    );
  }
  history() {
    return this.db
      .prepare(
        "SELECT revision, at, actor, summary FROM history ORDER BY revision DESC LIMIT 50",
      )
      .all();
  }
  close() {
    this.db.close();
  }
}
