import { backup } from "node:sqlite";
import { existsSync } from "node:fs";
import { Store } from "./store.ts";

process.umask(0o077);
const store = new Store(
  process.env.DATABASE_PATH ?? "data/dashboard.sqlite",
  process.env.INSTANCE_NAME ?? "Server",
);
try {
  if (process.argv[2] === "password") {
    if (process.stdin.isTTY)
      throw new Error(
        "Read the password from a secret file or pipe it through stdin; do not use a command-line argument.",
      );
    let password = "";
    for await (const chunk of process.stdin) {
      password += chunk;
      if (password.length > 1025) throw new Error("Password is too long.");
    }
    await store.setPassword(password.trimEnd());
    console.log("Administrator password set. Existing sessions revoked.");
  } else if (process.argv[2] === "backup") {
    const destination = process.argv[3];
    if (!destination || existsSync(destination))
      throw new Error(
        "Provide a new backup filename; existing files are never overwritten.",
      );
    await backup(store.db, destination);
    console.log(
      "Consistent SQLite backup created. Protect it: it includes authentication data.",
    );
  } else throw new Error("Expected password or backup.");
} finally {
  store.close();
}
