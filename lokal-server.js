import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import arizaHandler from "./api/ariza.js";
import {
  VALID_HOLATLAR,
  listArizalar,
  getHolatCounts,
  updateArizaHolat,
  deleteAriza,
} from "./db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3000;
const HOST = "localhost";
const MAX_BODY_BYTES = 10 * 1024;

async function loadEnvFile(envPath) {
  try {
    const content = await readFile(envPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;

      const eqIndex = line.indexOf("=");
      if (eqIndex === -1) continue;

      const key = line.slice(0, eqIndex).trim();
      let value = line.slice(eqIndex + 1).trim();

      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.error(".env faylini o'qishda xatolik:", err.message);
    }
  }
}

await loadEnvFile(path.join(__dirname, ".env"));

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { statusCode: 400 }));
      }
    });

    req.on("error", (err) => reject(err));
  });
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function checkAdminAuth(req, res) {
  const expectedPass = process.env.ADMIN_PAROL;
  if (!expectedPass) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("ADMIN_PAROL .env faylida sozlanmagan.");
    return false;
  }

  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Basic ")) {
    const encoded = authHeader.slice(6).trim();
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    const colonIndex = decoded.indexOf(":");
    if (colonIndex !== -1) {
      const user = decoded.slice(0, colonIndex);
      const pass = decoded.slice(colonIndex + 1);
      if (safeEqual(user, "admin") && safeEqual(pass, expectedPass)) {
        return true;
      }
    }
  }

  res.writeHead(401, {
    "WWW-Authenticate": 'Basic realm="Balans Plus Admin", charset="UTF-8"',
    "Content-Type": "text/plain; charset=utf-8",
  });
  res.end("Kirish taqiqlangan. Login va parol talab qilinadi.");
  return false;
}

function csvEscape(value) {
  const str = String(value ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

function buildCsv(rows) {
  const headers = ["ID", "Ism", "Telefon", "Xizmat", "Izoh", "Holat", "Yaratilgan"];
  const lines = [headers.map(csvEscape).join(",")];

  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.ism,
        row.telefon,
        row.xizmat,
        row.izoh,
        row.holat,
        row.yaratilgan,
      ]
        .map(csvEscape)
        .join(",")
    );
  }

  return "\uFEFF" + lines.join("\r\n");
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  const urlPath = parsedUrl.pathname;

  if (urlPath === "/api/ariza") {
    await arizaHandler(req, res);
    return;
  }

  // Protected admin routes
  if (urlPath === "/admin" || urlPath === "/admin/" || urlPath.startsWith("/api/admin")) {
    if (!checkAdminAuth(req, res)) {
      return;
    }
  }

  if (req.method === "GET" && (urlPath === "/admin" || urlPath === "/admin/")) {
    try {
      const html = await readFile(path.join(__dirname, "admin.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    } catch {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("admin.html faylini o'qib bo'lmadi.");
    }
    return;
  }

  if (req.method === "GET" && urlPath === "/api/admin/arizalar") {
    const q = parsedUrl.searchParams.get("q") || "";
    const holat = parsedUrl.searchParams.get("holat") || "";
    const arizalar = listArizalar({ q, holat });
    const counts = getHolatCounts();
    return sendJson(res, 200, { ok: true, arizalar, counts });
  }

  if (req.method === "GET" && urlPath === "/api/admin/csv") {
    const q = parsedUrl.searchParams.get("q") || "";
    const holat = parsedUrl.searchParams.get("holat") || "";
    const arizalar = listArizalar({ q, holat });
    const csv = buildCsv(arizalar);
    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="arizalar.csv"',
    });
    res.end(csv);
    return;
  }

  const holatMatch = urlPath.match(/^\/api\/admin\/arizalar\/(\d+)\/holat$/);
  if (req.method === "PATCH" && holatMatch) {
    const id = Number(holatMatch[1]);
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: "Noto'g'ri JSON." });
    }

    const holat = typeof body.holat === "string" ? body.holat.trim() : "";
    if (!VALID_HOLATLAR.includes(holat)) {
      return sendJson(res, 400, { ok: false, error: "Noto'g'ri holat qiymati." });
    }

    const updated = updateArizaHolat(id, holat);
    if (!updated) {
      return sendJson(res, 404, { ok: false, error: "Ariza topilmadi." });
    }

    return sendJson(res, 200, { ok: true, counts: getHolatCounts() });
  }

  const deleteMatch = urlPath.match(/^\/api\/admin\/arizalar\/(\d+)$/);
  if (req.method === "DELETE" && deleteMatch) {
    const id = Number(deleteMatch[1]);
    const deleted = deleteAriza(id);
    if (!deleted) {
      return sendJson(res, 404, { ok: false, error: "Ariza topilmadi." });
    }

    return sendJson(res, 200, { ok: true, counts: getHolatCounts() });
  }

  if (req.method === "GET" && (urlPath === "/" || urlPath === "/index.html")) {
    try {
      const html = await readFile(path.join(__dirname, "index.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    } catch {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("index.html faylini o'qib bo'lmadi.");
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Sahifa topilmadi.");
});

server.listen(PORT, HOST, () => {
  console.log(`Server ishga tushdi: http://${HOST}:${PORT}`);
});
