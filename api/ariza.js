import { saveAriza } from "../db.js";

const MAX_BODY_BYTES = 10 * 1024;
const LIMITS = {
  nameMin: 2,
  nameMax: 80,
  phoneMinDigits: 7,
  phoneMaxDigits: 15,
  phoneMaxLength: 25,
  serviceMin: 2,
  serviceMax: 100,
  noteMax: 500,
};

function sendJson(res, statusCode, payload) {
  if (typeof res.status === "function" && typeof res.json === "function") {
    return res.status(statusCode).json(payload);
  }
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

async function parseJsonBody(req) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }
  if (typeof req.body === "string") {
    return JSON.parse(req.body);
  }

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

function validatePayload(data) {
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const phone = typeof data.phone === "string" ? data.phone.trim() : "";
  const service = typeof data.service === "string" ? data.service.trim() : "";
  const note = typeof data.note === "string" ? data.note.trim() : "";
  const honeypot = typeof data.website === "string" ? data.website.trim() : "";

  if (honeypot.length > 0) {
    return { isBot: true };
  }

  if (name.length < LIMITS.nameMin || name.length > LIMITS.nameMax) {
    return { error: `Ism ${LIMITS.nameMin} dan ${LIMITS.nameMax} tagacha belgidan iborat bo'lishi kerak.` };
  }

  const phoneDigits = phone.replace(/\D/g, "");
  const phoneAllowed = /^[+\d\s()-]+$/.test(phone);
  if (
    !phoneAllowed ||
    phone.length > LIMITS.phoneMaxLength ||
    phoneDigits.length < LIMITS.phoneMinDigits ||
    phoneDigits.length > LIMITS.phoneMaxDigits
  ) {
    return { error: "Telefon raqami noto'g'ri formatda." };
  }

  if (service.length < LIMITS.serviceMin || service.length > LIMITS.serviceMax) {
    return { error: "Xizmat turini tanlang." };
  }

  if (note.length > LIMITS.noteMax) {
    return { error: `Izoh ${LIMITS.noteMax} ta belgidan oshmasligi kerak.` };
  }

  return {
    isBot: false,
    values: { name, phone, service, note },
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { ok: false, error: "Faqat POST so'rovi qabul qilinadi." });
  }

  let body;
  try {
    body = await parseJsonBody(req);
  } catch (err) {
    const status = err.statusCode || 400;
    return sendJson(res, status, { ok: false, error: "So'rov ma'lumotlari noto'g'ri." });
  }

  const validation = validatePayload(body);
  if (validation.isBot) {
    return sendJson(res, 200, { ok: true });
  }
  if (validation.error) {
    return sendJson(res, 400, { ok: false, error: validation.error });
  }

  const { name, phone, service, note } = validation.values;

  let arizaId;
  try {
    arizaId = saveAriza({
      ism: name,
      telefon: phone,
      xizmat: service,
      izoh: note,
    });
  } catch {
    return sendJson(res, 500, {
      ok: false,
      error: "Arizani bazaga saqlashda xatolik yuz berdi.",
    });
  }

  const botToken = process.env.BOT_TOKEN;
  const chatId = process.env.CHAT_ID;
  if (!botToken || !chatId) {
    return sendJson(res, 200, { ok: true, id: arizaId, telegramSent: false });
  }

  const text = [
    `Yangi ariza #${arizaId}`,
    "",
    `Ism: ${name}`,
    `Telefon: ${phone}`,
    `Xizmat: ${service}`,
    `Izoh: ${note || "—"}`,
  ].join("\n");

  try {
    const tgResponse = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
      }),
    });

    return sendJson(res, 200, {
      ok: true,
      id: arizaId,
      telegramSent: tgResponse.ok,
    });
  } catch {
    return sendJson(res, 200, {
      ok: true,
      id: arizaId,
      telegramSent: false,
    });
  }
}
