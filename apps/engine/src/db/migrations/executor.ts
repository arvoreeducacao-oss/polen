import type { Migration } from "../migrations.ts";

export const executorMigrations: Migration[] = [
  {
    id: "executor_0001_log",
    statements: [
      `CREATE TABLE executor_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        op TEXT NOT NULL,
        outcome TEXT NOT NULL,
        detail TEXT
      )`,
    ],
  },
  {
    id: "executor_0002_folders",
    statements: [
      `CREATE TABLE executor_folders (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        added_at TEXT NOT NULL
      )`,
    ],
  },
];
