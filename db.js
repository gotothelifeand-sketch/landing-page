import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname, "arizalar.db");

const db = new DatabaseSync(dbPath);

export const VALID_HOLATLAR = ["yangi", "jarayonda", "mijoz", "rad"];

db.exec(`
  CREATE TABLE IF NOT EXISTS arizalar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ism TEXT NOT NULL,
    telefon TEXT NOT NULL,
    xizmat TEXT NOT NULL,
    izoh TEXT DEFAULT '',
    holat TEXT NOT NULL DEFAULT 'yangi',
    yaratilgan TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  )
`);

const insertArizaStmt = db.prepare(
  "INSERT INTO arizalar (ism, telefon, xizmat, izoh) VALUES (?, ?, ?, ?)"
);
const updateHolatStmt = db.prepare(
  "UPDATE arizalar SET holat = ? WHERE id = ?"
);
const deleteArizaStmt = db.prepare(
  "DELETE FROM arizalar WHERE id = ?"
);
const countByHolatStmt = db.prepare(
  "SELECT holat, COUNT(*) AS soni FROM arizalar GROUP BY holat"
);

export function saveAriza({ ism, telefon, xizmat, izoh }) {
  const result = insertArizaStmt.run(ism, telefon, xizmat, izoh || "");
  return Number(result.lastInsertRowid);
}

export function listArizalar({ q = "", holat = "" } = {}) {
  const conditions = [];
  const params = [];

  if (holat && VALID_HOLATLAR.includes(holat)) {
    conditions.push("holat = ?");
    params.push(holat);
  }

  const trimmedQ = q.trim();
  if (trimmedQ) {
    const pattern = `%${trimmedQ}%`;
    conditions.push("(ism LIKE ? OR telefon LIKE ? OR xizmat LIKE ? OR izoh LIKE ?)");
    params.push(pattern, pattern, pattern, pattern);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `SELECT id, ism, telefon, xizmat, izoh, holat, yaratilgan FROM arizalar ${whereClause} ORDER BY id DESC`;
  return db.prepare(sql).all(...params);
}

export function getHolatCounts() {
  const counts = { jami: 0, yangi: 0, jarayonda: 0, mijoz: 0, rad: 0 };
  const rows = countByHolatStmt.all();
  for (const row of rows) {
    const count = Number(row.soni) || 0;
    counts.jami += count;
    if (row.holat in counts) {
      counts[row.holat] = count;
    }
  }
  return counts;
}

export function updateArizaHolat(id, holat) {
  if (!VALID_HOLATLAR.includes(holat)) {
    return false;
  }
  const result = updateHolatStmt.run(holat, id);
  return result.changes > 0;
}

export function deleteAriza(id) {
  const result = deleteArizaStmt.run(id);
  return result.changes > 0;
}

export default db;
