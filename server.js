const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { URL } = require("node:url");
const { db, DB_PATH, initDatabase, hashPassword, verifyPassword, hashOtp } = require("./db");

initDatabase();

const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = __dirname;
const SESSION_SECRET = process.env.AUTOCARE_SESSION_SECRET || crypto.createHash("sha256").update(DB_PATH + ":autocare-dev-secret").digest("hex");
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COUPONS = { AUTOCARE10: 0.1, SMARTCARE15: 0.15, FIRST200: 200 };

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".xsl": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const BLOCKED_FILES = new Set(["server.js", "db.js", "package.json", "package-lock.json", "render.yaml", "dockerfile", "vercel.json", "autocare.db", "autocare.db-wal", "autocare.db-shm"]);

// Simple sliding-window rate limiter per IP + bucket
const rateBuckets = new Map();
function checkRateLimit(key, maxRequests, windowMs) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start > windowMs) {
    bucket = { start: now, count: 0 };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count <= maxRequests;
}

function getClientIp(req) {
  return String(req.socket.remoteAddress || "local");
}

function setSecurityHeaders(res, isXml = false) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (!isXml) {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://images.unsplash.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'"
    );
  }
}

function sendJson(res, status, data, extraHeaders = {}) {
  setSecurityHeaders(res);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function sendError(res, status, message, extra = {}) {
  sendJson(res, status, { error: message, ...extra });
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload.uid || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function getAuthUser(req) {
  let token = "";
  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  } else {
    const cookies = parseCookies(req.headers.cookie || "");
    token = cookies.autocare_session || "";
  }
  const payload = verifyToken(token);
  if (!payload) return null;
  return db
    .prepare("SELECT id, full_name, email, phone, location, role, is_verified, created_at FROM users WHERE id = ?")
    .get(payload.uid) || null;
}

function requireAuth(req, res) {
  const user = getAuthUser(req);
  if (!user) {
    sendError(res, 401, "Authentication required. Please log in first.");
    return null;
  }
  return user;
}

function makeSessionCookie(token, maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000)) {
  return `autocare_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("BODY_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sanitizeText(value, maxLen = 500) {
  return String(value ?? "").trim().replace(/\u0000/g, "").slice(0, maxLen);
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function mapService(row) {
  return {
    slug: row.slug,
    name: row.name,
    category: row.category,
    icon: row.icon,
    description: row.description,
    price: Number(row.price),
    duration_mins: row.duration_mins,
    interval_km: row.interval_km,
    includes: JSON.parse(row.includes_json || "[]"),
  };
}

function getCartSnapshot(userId) {
  const rows = db
    .prepare(`
      SELECT c.id, c.service_slug, c.quantity, c.added_at,
             s.name, s.category, s.icon, s.description, s.price, s.duration_mins
      FROM cart_items c
      JOIN services s ON s.slug = c.service_slug
      WHERE c.user_id = ?
      ORDER BY c.added_at DESC
    `)
    .all(userId);
  const items = rows.map((r) => ({
    ...r,
    price: Number(r.price),
    line_total: Number(r.price) * r.quantity,
  }));
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  const gst = Math.round(subtotal * 0.18 * 100) / 100;
  return { items, count, subtotal, gst, total: Math.round((subtotal + gst) * 100) / 100 };
}

function buildLiveXml(user) {
  const vehicles = user
    ? db.prepare("SELECT * FROM vehicles WHERE user_id = ? ORDER BY id ASC").all(user.id)
    : db.prepare("SELECT * FROM vehicles ORDER BY id ASC LIMIT 5").all();
  const logs = user
    ? db.prepare("SELECT * FROM maintenance_logs WHERE user_id = ? ORDER BY service_date DESC").all(user.id)
    : db.prepare("SELECT * FROM maintenance_logs ORDER BY service_date DESC LIMIT 10").all();
  const reminders = user
    ? db.prepare("SELECT * FROM reminders WHERE user_id = ? ORDER BY due_date ASC").all(user.id)
    : db.prepare("SELECT * FROM reminders ORDER BY due_date ASC LIMIT 10").all();

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<!-- Generated live from AutoCare SQLite Database at ${new Date().toISOString()} -->`,
    "<autocareDatabase>",
    "  <vehicles>",
  ];

  for (const v of vehicles) {
    lines.push(
      `    <vehicle id="V-${v.id}" regNumber="${escapeXml(v.reg_number)}" type="${escapeXml(v.vehicle_type)}">`,
      `      <brand>${escapeXml(v.brand)}</brand>`,
      `      <model>${escapeXml(v.model)}</model>`,
      `      <year>${v.year}</year>`,
      `      <fuelType>${escapeXml(v.fuel_type)}</fuelType>`,
      `      <transmission>${escapeXml(v.transmission)}</transmission>`,
      `      <odometerKm>${v.odometer_km}</odometerKm>`,
      `      <healthScore>${v.health_score}</healthScore>`,
      `      <lastService>${escapeXml(v.last_service_date || "N/A")}</lastService>`,
      `      <nextService>${escapeXml(v.next_service_date || "N/A")}</nextService>`,
      "    </vehicle>"
    );
  }
  lines.push("  </vehicles>", "  <maintenanceHistory>");
  for (const l of logs) {
    lines.push(
      `    <record id="M-${l.id}" vehicleId="V-${l.vehicle_id}">`,
      `      <service>${escapeXml(l.service_name)}</service>`,
      `      <date>${escapeXml(l.service_date)}</date>`,
      `      <odometerKm>${l.odometer_km}</odometerKm>`,
      `      <cost currency="INR">${Number(l.cost).toFixed(2)}</cost>`,
      `      <serviceCenter>${escapeXml(l.service_center)}</serviceCenter>`,
      `      <notes>${escapeXml(l.notes)}</notes>`,
      "    </record>"
    );
  }
  lines.push("  </maintenanceHistory>", "  <reminders>");
  for (const r of reminders) {
    lines.push(
      `    <reminder id="R-${r.id}" vehicleId="V-${r.vehicle_id || 0}" status="${escapeXml(r.status)}">`,
      `      <title>${escapeXml(r.title)}</title>`,
      `      <dueDate>${escapeXml(r.due_date)}</dueDate>`,
      `      <type>${escapeXml(r.reminder_type)}</type>`,
      "    </reminder>"
    );
  }
  lines.push("  </reminders>", "</autocareDatabase>");
  return lines.join("\n");
}

function serveStatic(req, res, pathname) {
  let reqPath = decodeURIComponent(pathname);
  if (reqPath === "/") reqPath = "/index.html";
  if (reqPath === "/service-details.html") reqPath = "/service_details.html";

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(ROOT_DIR, safePath);
  if (!fullPath.startsWith(ROOT_DIR)) {
    sendError(res, 403, "Forbidden");
    return;
  }

  const base = path.basename(fullPath).toLowerCase();
  if (BLOCKED_FILES.has(base) || base.endsWith(".db") || base.startsWith(".")) {
    sendError(res, 403, "Forbidden");
    return;
  }

  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h1>404 - Page Not Found</h1><p><a href='/index.html'>Return to AutoCare Home</a></p>");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    setSecurityHeaders(res, ext === ".xml");
    res.writeHead(200, { "Content-Type": contentType });
    fs.createReadStream(fullPath).pipe(res);
  });
}

async function handleApi(req, res, urlObj) {
  const { pathname, searchParams } = urlObj;
  const method = req.method.toUpperCase();
  const ip = getClientIp(req);

  try {
    // Health check
    if (pathname === "/api/health" && method === "GET") {
      return sendJson(res, 200, {
        status: "ok",
        app: "AutoCare Smart Vehicle Maintenance & Reminder System",
        database: "SQLite (node:sqlite)",
        timestamp: new Date().toISOString(),
      });
    }

    // Services catalogue (public GET)
    if (pathname === "/api/services" && method === "GET") {
      const q = sanitizeText(searchParams.get("q") || "", 60).toLowerCase();
      const category = sanitizeText(searchParams.get("category") || "", 40);
      let rows = db.prepare("SELECT * FROM services ORDER BY rowid ASC").all().map(mapService);
      if (category && category !== "All") rows = rows.filter((s) => s.category === category);
      if (q) rows = rows.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q));
      return sendJson(res, 200, { services: rows });
    }

    const serviceMatch = pathname.match(/^\/api\/services\/([a-z0-9-]+)$/i);
    if (serviceMatch && method === "GET") {
      const row = db.prepare("SELECT * FROM services WHERE slug = ?").get(serviceMatch[1].toLowerCase());
      if (!row) return sendError(res, 404, "Service not found.");
      return sendJson(res, 200, { service: mapService(row) });
    }

    // Authentication (Expt 8)
    if (pathname === "/api/auth/register" && method === "POST") {
      if (!checkRateLimit(`reg:${ip}`, 15, 60_000)) {
        return sendError(res, 429, "Too many registration attempts. Please try again in a minute.");
      }
      const body = await readJsonBody(req);
      const fullName = sanitizeText(body.fullName || body.name, 80);
      const email = sanitizeText(body.email, 120).toLowerCase();
      const phone = sanitizeText(body.phone || "", 15);
      const location = sanitizeText(body.location || "Tamil Nadu, India", 80);
      const password = String(body.password || "");

      if (fullName.length < 2) return sendError(res, 400, "Full name must be at least 2 characters.");
      if (!isValidEmail(email)) return sendError(res, 400, "Please provide a valid email address.");
      if (phone && !/^\d{10}$/.test(phone)) return sendError(res, 400, "Mobile number must be exactly 10 digits.");
      if (password.length < 8) return sendError(res, 400, "Password must be at least 8 characters long.");

      const exists = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
      if (exists) return sendError(res, 409, "An account with this email already exists.");

      const result = db.prepare(`
        INSERT INTO users (full_name, email, phone, password_hash, location, role, is_verified)
        VALUES (?, ?, ?, ?, ?, 'user', 0)
      `).run(fullName, email, phone, hashPassword(password), location);
      const uid = Number(result.lastInsertRowid);

      // Give new users one starter vehicle placeholder if they provided vehicle info
      const user = db
        .prepare("SELECT id, full_name, email, phone, location, role, is_verified, created_at FROM users WHERE id = ?")
        .get(uid);
      const token = signToken({ uid, email, exp: Date.now() + SESSION_TTL_MS });
      return sendJson(res, 201, { user, token, message: "Account created successfully." }, { "Set-Cookie": makeSessionCookie(token) });
    }

    if (pathname === "/api/auth/login" && method === "POST") {
      if (!checkRateLimit(`login:${ip}`, 20, 60_000)) {
        return sendError(res, 429, "Too many login attempts. Please wait a minute.");
      }
      const body = await readJsonBody(req);
      const email = sanitizeText(body.email, 120).toLowerCase();
      const password = String(body.password || "");
      if (!email || !password) return sendError(res, 400, "Email and password are required.");

      const row = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
      if (!row || !verifyPassword(password, row.password_hash)) {
        return sendError(res, 401, "Invalid email or password.");
      }

      const token = signToken({ uid: row.id, email: row.email, exp: Date.now() + SESSION_TTL_MS });
      const user = {
        id: row.id,
        full_name: row.full_name,
        email: row.email,
        phone: row.phone,
        location: row.location,
        role: row.role,
        is_verified: row.is_verified,
        created_at: row.created_at,
      };
      return sendJson(res, 200, { user, token, message: "Signed in successfully." }, { "Set-Cookie": makeSessionCookie(token) });
    }

    if (pathname === "/api/auth/logout" && method === "POST") {
      return sendJson(res, 200, { message: "Logged out." }, { "Set-Cookie": makeSessionCookie("", 0) });
    }

    if (pathname === "/api/auth/me" && method === "GET") {
      const user = getAuthUser(req);
      if (!user) return sendJson(res, 200, { authenticated: false, user: null });
      return sendJson(res, 200, { authenticated: true, user });
    }

    // OTP Manager (Expt 11)
    if (pathname === "/api/otp/send" && method === "POST") {
      if (!checkRateLimit(`otp:${ip}`, 10, 60_000)) {
        return sendError(res, 429, "Too many OTP requests. Please wait a minute.");
      }
      const user = getAuthUser(req);
      const body = await readJsonBody(req);
      const channel = body.channel === "sms" ? "sms" : "email";
      const target = sanitizeText(body.target || (user ? (channel === "sms" ? user.phone || user.email : user.email) : ""), 120).toLowerCase();
      if (!target) return sendError(res, 400, "Please enter an email address or 10-digit mobile number.");
      if (channel === "email" && !isValidEmail(target)) return sendError(res, 400, "Invalid email address for OTP.");
      if (channel === "sms" && !/^\d{10}$/.test(target)) return sendError(res, 400, "Invalid 10-digit mobile number for OTP.");

      const now = Date.now();
      const recent = db.prepare("SELECT created_at FROM otps WHERE target = ? ORDER BY created_at DESC LIMIT 1").get(target);
      if (recent && now - recent.created_at < 30_000) {
        const waitSec = Math.ceil((30_000 - (now - recent.created_at)) / 1000);
        return sendError(res, 429, `Please wait ${waitSec}s before requesting another OTP.`, { retryAfterSeconds: waitSec });
      }

      // Invalidate old active OTPs for this target
      db.prepare("UPDATE otps SET consumed = 1 WHERE target = ? AND consumed = 0").run(target);

      const otpCode = String(crypto.randomInt(100000, 1000000));
      const expiresAt = now + 5 * 60 * 1000;
      db.prepare(`
        INSERT INTO otps (user_id, target, channel, otp_hash, attempts, max_attempts, expires_at, consumed, created_at)
        VALUES (?, ?, ?, ?, 0, 3, ?, 0, ?)
      `).run(user ? user.id : null, target, channel, hashOtp(otpCode), expiresAt, now);

      return sendJson(res, 200, {
        message: `OTP generated for ${target} via ${channel.toUpperCase()}.`,
        channel,
        target,
        expiresAt,
        expiresInSeconds: 300,
        demoMode: true,
        demoOtp: otpCode,
      });
    }

    if (pathname === "/api/otp/verify" && method === "POST") {
      const user = getAuthUser(req);
      const body = await readJsonBody(req);
      const target = sanitizeText(body.target || (user ? user.email : ""), 120).toLowerCase();
      const code = sanitizeText(body.code || "", 10);
      if (!target || !/^\d{6}$/.test(code)) {
        return sendError(res, 400, "Target and a 6-digit OTP code are required.");
      }

      const record = db
        .prepare("SELECT * FROM otps WHERE target = ? AND consumed = 0 ORDER BY created_at DESC LIMIT 1")
        .get(target);
      if (!record) return sendError(res, 404, "No active OTP found. Please request a new code.");
      if (Date.now() > record.expires_at) {
        db.prepare("UPDATE otps SET consumed = 1 WHERE id = ?").run(record.id);
        return sendError(res, 410, "This OTP has expired. Please request a new one.");
      }
      if (record.attempts >= record.max_attempts) {
        db.prepare("UPDATE otps SET consumed = 1 WHERE id = ?").run(record.id);
        return sendError(res, 429, "Maximum verification attempts exceeded. Request a new OTP.");
      }

      const incomingHash = Buffer.from(hashOtp(code), "hex");
      const storedHash = Buffer.from(record.otp_hash, "hex");
      const matches = incomingHash.length === storedHash.length && crypto.timingSafeEqual(incomingHash, storedHash);

      if (!matches) {
        const nextAttempts = record.attempts + 1;
        const consumed = nextAttempts >= record.max_attempts ? 1 : 0;
        db.prepare("UPDATE otps SET attempts = ?, consumed = ? WHERE id = ?").run(nextAttempts, consumed, record.id);
        const remaining = Math.max(0, record.max_attempts - nextAttempts);
        return sendError(res, 400, `Incorrect OTP. ${remaining} attempt(s) remaining.`, { remainingAttempts: remaining });
      }

      db.prepare("UPDATE otps SET consumed = 1 WHERE id = ?").run(record.id);
      if (user) {
        db.prepare("UPDATE users SET is_verified = 1 WHERE id = ?").run(user.id);
      } else {
        db.prepare("UPDATE users SET is_verified = 1 WHERE email = ? OR phone = ?").run(target, target);
      }
      return sendJson(res, 200, { verified: true, target, message: "OTP verified successfully!" });
    }

    if (pathname === "/api/otp/status" && method === "GET") {
      const user = getAuthUser(req);
      const totalIssued = db.prepare("SELECT COUNT(*) AS c FROM otps").get().c;
      return sendJson(res, 200, {
        authenticated: Boolean(user),
        isVerified: user ? Boolean(user.is_verified) : false,
        email: user ? user.email : null,
        phone: user ? user.phone : null,
        totalIssued,
      });
    }

    // Vehicles API (Expt 7 + 12 + 13)
    if (pathname === "/api/vehicles" && method === "GET") {
      const user = getAuthUser(req);
      const vehicles = user
        ? db.prepare("SELECT * FROM vehicles WHERE user_id = ? ORDER BY id ASC").all(user.id)
        : db.prepare("SELECT * FROM vehicles ORDER BY id ASC LIMIT 3").all();
      return sendJson(res, 200, { vehicles, scope: user ? "user" : "demo-preview" });
    }

    if (pathname === "/api/vehicles" && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      const body = await readJsonBody(req);
      const brand = sanitizeText(body.brand, 50);
      const model = sanitizeText(body.model, 50);
      const year = Number(body.year || new Date().getFullYear());
      const regNumber = sanitizeText(body.reg_number || body.regNumber, 25).toUpperCase();
      if (!brand || !model || !regNumber) return sendError(res, 400, "Brand, model, and registration number are required.");
      if (year < 1950 || year > 2030) return sendError(res, 400, "Enter a valid model year.");
      try {
        const result = db.prepare(`
          INSERT INTO vehicles (user_id, brand, model, year, reg_number, color, vehicle_type, fuel_type, transmission, odometer_km, health_score, last_service_date, next_service_date, image_url)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          user.id, brand, model, year, regNumber,
          sanitizeText(body.color || "Silver", 30),
          sanitizeText(body.vehicle_type || body.type || "Car", 30),
          sanitizeText(body.fuel_type || body.fuel || "Petrol", 20),
          sanitizeText(body.transmission || "Automatic", 20),
          Math.max(0, Number(body.odometer_km || 0)),
          Math.min(100, Math.max(0, Number(body.health_score ?? 95))),
          sanitizeText(body.last_service_date || "", 20) || null,
          sanitizeText(body.next_service_date || "", 20) || null,
          sanitizeText(body.image_url || "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=1200&auto=format&fit=crop", 300)
        );
        const vehicle = db.prepare("SELECT * FROM vehicles WHERE id = ?").get(Number(result.lastInsertRowid));
        return sendJson(res, 201, { vehicle });
      } catch (e) {
        if (String(e.message).includes("UNIQUE")) return sendError(res, 409, "Registration number already exists.");
        throw e;
      }
    }

    const vehicleMatch = pathname.match(/^\/api\/vehicles\/(\d+)$/);
    if (vehicleMatch && (method === "PUT" || method === "PATCH")) {
      const user = requireAuth(req, res);
      if (!user) return;
      const vid = Number(vehicleMatch[1]);
      const existing = db.prepare("SELECT * FROM vehicles WHERE id = ? AND user_id = ?").get(vid, user.id);
      if (!existing) return sendError(res, 404, "Vehicle not found.");
      const body = await readJsonBody(req);
      db.prepare(`
        UPDATE vehicles SET
          brand = ?, model = ?, year = ?, color = ?, fuel_type = ?, transmission = ?,
          odometer_km = ?, health_score = ?, last_service_date = ?, next_service_date = ?
        WHERE id = ? AND user_id = ?
      `).run(
        sanitizeText(body.brand ?? existing.brand, 50),
        sanitizeText(body.model ?? existing.model, 50),
        Number(body.year ?? existing.year),
        sanitizeText(body.color ?? existing.color, 30),
        sanitizeText(body.fuel_type ?? existing.fuel_type, 20),
        sanitizeText(body.transmission ?? existing.transmission, 20),
        Math.max(0, Number(body.odometer_km ?? existing.odometer_km)),
        Math.min(100, Math.max(0, Number(body.health_score ?? existing.health_score))),
        sanitizeText(body.last_service_date ?? existing.last_service_date ?? "", 20) || null,
        sanitizeText(body.next_service_date ?? existing.next_service_date ?? "", 20) || null,
        vid, user.id
      );
      return sendJson(res, 200, { vehicle: db.prepare("SELECT * FROM vehicles WHERE id = ?").get(vid) });
    }

    if (vehicleMatch && method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      const info = db.prepare("DELETE FROM vehicles WHERE id = ? AND user_id = ?").run(Number(vehicleMatch[1]), user.id);
      if (info.changes === 0) return sendError(res, 404, "Vehicle not found.");
      return sendJson(res, 200, { deleted: true });
    }

    // Tasks API (Expt 7 + Expt 15 React To-do List)
    if (pathname === "/api/tasks" && method === "GET") {
      const user = getAuthUser(req);
      const tasks = user
        ? db.prepare(`
            SELECT t.*, v.brand || ' ' || v.model AS vehicle_name, v.reg_number
            FROM tasks t LEFT JOIN vehicles v ON v.id = t.vehicle_id
            WHERE t.user_id = ?
            ORDER BY t.completed ASC, t.due_date ASC, t.id DESC
          `).all(user.id)
        : db.prepare(`
            SELECT t.*, v.brand || ' ' || v.model AS vehicle_name, v.reg_number
            FROM tasks t LEFT JOIN vehicles v ON v.id = t.vehicle_id
            ORDER BY t.completed ASC, t.due_date ASC LIMIT 10
          `).all();
      return sendJson(res, 200, { tasks, scope: user ? "user" : "demo-preview" });
    }

    if (pathname === "/api/tasks" && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      const body = await readJsonBody(req);
      const title = sanitizeText(body.title, 120);
      if (title.length < 2) return sendError(res, 400, "Task title is required.");
      const priority = ["Low", "Medium", "High"].includes(body.priority) ? body.priority : "Medium";
      const vehicleId = body.vehicle_id ? Number(body.vehicle_id) : null;
      if (vehicleId) {
        const owns = db.prepare("SELECT id FROM vehicles WHERE id = ? AND user_id = ?").get(vehicleId, user.id);
        if (!owns) return sendError(res, 400, "Selected vehicle not found.");
      }
      const result = db.prepare(`
        INSERT INTO tasks (user_id, vehicle_id, title, category, priority, due_date, target_km, estimated_cost, notes, completed)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      `).run(
        user.id, vehicleId, title,
        sanitizeText(body.category || "General", 40),
        priority,
        sanitizeText(body.due_date || "", 20) || null,
        body.target_km ? Math.max(0, Number(body.target_km)) : null,
        Math.max(0, Number(body.estimated_cost || 0)),
        sanitizeText(body.notes || "", 400)
      );
      const task = db.prepare(`
        SELECT t.*, v.brand || ' ' || v.model AS vehicle_name, v.reg_number
        FROM tasks t LEFT JOIN vehicles v ON v.id = t.vehicle_id WHERE t.id = ?
      `).get(Number(result.lastInsertRowid));
      return sendJson(res, 201, { task });
    }

    const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
    if (taskMatch && (method === "PATCH" || method === "PUT")) {
      const user = requireAuth(req, res);
      if (!user) return;
      const tid = Number(taskMatch[1]);
      const existing = db.prepare("SELECT * FROM tasks WHERE id = ? AND user_id = ?").get(tid, user.id);
      if (!existing) return sendError(res, 404, "Task not found.");
      const body = await readJsonBody(req);
      const completed = body.completed !== undefined ? (body.completed ? 1 : 0) : existing.completed;
      const priority = body.priority && ["Low", "Medium", "High"].includes(body.priority) ? body.priority : existing.priority;
      db.prepare(`
        UPDATE tasks SET
          title = ?, category = ?, priority = ?, due_date = ?, target_km = ?,
          estimated_cost = ?, notes = ?, completed = ?, completed_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        sanitizeText(body.title ?? existing.title, 120),
        sanitizeText(body.category ?? existing.category, 40),
        priority,
        body.due_date !== undefined ? (sanitizeText(body.due_date, 20) || null) : existing.due_date,
        body.target_km !== undefined ? (body.target_km ? Math.max(0, Number(body.target_km)) : null) : existing.target_km,
        body.estimated_cost !== undefined ? Math.max(0, Number(body.estimated_cost)) : existing.estimated_cost,
        sanitizeText(body.notes ?? existing.notes, 400),
        completed,
        completed ? new Date().toISOString() : null,
        tid, user.id
      );
      const task = db.prepare(`
        SELECT t.*, v.brand || ' ' || v.model AS vehicle_name, v.reg_number
        FROM tasks t LEFT JOIN vehicles v ON v.id = t.vehicle_id WHERE t.id = ?
      `).get(tid);
      return sendJson(res, 200, { task });
    }

    if (taskMatch && method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      const info = db.prepare("DELETE FROM tasks WHERE id = ? AND user_id = ?").run(Number(taskMatch[1]), user.id);
      if (info.changes === 0) return sendError(res, 404, "Task not found.");
      return sendJson(res, 200, { deleted: true });
    }

    // Reminders API (Expt 7 + Expt 12)
    if (pathname === "/api/reminders" && method === "GET") {
      const user = getAuthUser(req);
      const reminders = user
        ? db.prepare(`
            SELECT r.*, v.brand || ' ' || v.model AS vehicle_name
            FROM reminders r LEFT JOIN vehicles v ON v.id = r.vehicle_id
            WHERE r.user_id = ? ORDER BY r.due_date ASC
          `).all(user.id)
        : db.prepare(`
            SELECT r.*, v.brand || ' ' || v.model AS vehicle_name
            FROM reminders r LEFT JOIN vehicles v ON v.id = r.vehicle_id
            ORDER BY r.due_date ASC LIMIT 5
          `).all();
      return sendJson(res, 200, { reminders, scope: user ? "user" : "demo-preview" });
    }

    if (pathname === "/api/reminders" && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      const body = await readJsonBody(req);
      const title = sanitizeText(body.title, 120);
      const dueDate = sanitizeText(body.due_date, 20);
      if (!title || !dueDate) return sendError(res, 400, "Title and due date are required.");
      const vehicleId = body.vehicle_id ? Number(body.vehicle_id) : null;
      const result = db.prepare(`
        INSERT INTO reminders (user_id, vehicle_id, title, due_date, reminder_type, status)
        VALUES (?, ?, ?, ?, ?, 'Active')
      `).run(user.id, vehicleId, title, dueDate, sanitizeText(body.reminder_type || "Service", 30));
      const reminder = db.prepare("SELECT * FROM reminders WHERE id = ?").get(Number(result.lastInsertRowid));
      return sendJson(res, 201, { reminder });
    }

    const remMatch = pathname.match(/^\/api\/reminders\/(\d+)$/);
    if (remMatch && method === "PATCH") {
      const user = requireAuth(req, res);
      if (!user) return;
      const body = await readJsonBody(req);
      const status = ["Active", "Snoozed", "Done"].includes(body.status) ? body.status : "Active";
      const info = db.prepare("UPDATE reminders SET status = ? WHERE id = ? AND user_id = ?").run(status, Number(remMatch[1]), user.id);
      if (info.changes === 0) return sendError(res, 404, "Reminder not found.");
      return sendJson(res, 200, { reminder: db.prepare("SELECT * FROM reminders WHERE id = ?").get(Number(remMatch[1])) });
    }

    if (remMatch && method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      const info = db.prepare("DELETE FROM reminders WHERE id = ? AND user_id = ?").run(Number(remMatch[1]), user.id);
      if (info.changes === 0) return sendError(res, 404, "Reminder not found.");
      return sendJson(res, 200, { deleted: true });
    }

    // Maintenance Logs API (Expt 13)
    if (pathname === "/api/maintenance-logs" && method === "GET") {
      const user = getAuthUser(req);
      const logs = user
        ? db.prepare(`
            SELECT m.*, v.brand || ' ' || v.model AS vehicle_name, v.reg_number
            FROM maintenance_logs m JOIN vehicles v ON v.id = m.vehicle_id
            WHERE m.user_id = ? ORDER BY m.service_date DESC, m.id DESC
          `).all(user.id)
        : db.prepare(`
            SELECT m.*, v.brand || ' ' || v.model AS vehicle_name, v.reg_number
            FROM maintenance_logs m JOIN vehicles v ON v.id = m.vehicle_id
            ORDER BY m.service_date DESC LIMIT 10
          `).all();
      return sendJson(res, 200, { logs, scope: user ? "user" : "demo-preview" });
    }

    if (pathname === "/api/maintenance-logs" && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      const body = await readJsonBody(req);
      const vehicleId = Number(body.vehicle_id);
      const owns = db.prepare("SELECT id FROM vehicles WHERE id = ? AND user_id = ?").get(vehicleId, user.id);
      if (!owns) return sendError(res, 400, "Valid vehicle is required.");
      const serviceName = sanitizeText(body.service_name, 80);
      const serviceDate = sanitizeText(body.service_date, 20);
      if (!serviceName || !serviceDate) return sendError(res, 400, "Service name and date are required.");
      const result = db.prepare(`
        INSERT INTO maintenance_logs (user_id, vehicle_id, service_slug, service_name, service_date, odometer_km, cost, service_center, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        user.id, vehicleId,
        sanitizeText(body.service_slug || "", 30) || null,
        serviceName, serviceDate,
        Math.max(0, Number(body.odometer_km || 0)),
        Math.max(0, Number(body.cost || 0)),
        sanitizeText(body.service_center || "AutoCare Authorized Center", 100),
        sanitizeText(body.notes || "", 400)
      );
      return sendJson(res, 201, { log: db.prepare("SELECT * FROM maintenance_logs WHERE id = ?").get(Number(result.lastInsertRowid)) });
    }

    const logMatch = pathname.match(/^\/api\/maintenance-logs\/(\d+)$/);
    if (logMatch && method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      const info = db.prepare("DELETE FROM maintenance_logs WHERE id = ? AND user_id = ?").run(Number(logMatch[1]), user.id);
      if (info.changes === 0) return sendError(res, 404, "Log not found.");
      return sendJson(res, 200, { deleted: true });
    }

    // Cart & Orders API (Expt 9 + Expt 10)
    if (pathname === "/api/cart" && method === "GET") {
      const user = getAuthUser(req);
      if (!user) return sendJson(res, 200, { items: [], count: 0, subtotal: 0, gst: 0, total: 0, authenticated: false });
      return sendJson(res, 200, { ...getCartSnapshot(user.id), authenticated: true });
    }

    if (pathname === "/api/cart" && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      const body = await readJsonBody(req);
      const slug = sanitizeText(body.service_slug || body.slug, 30).toLowerCase();
      const qty = Math.min(10, Math.max(1, Number(body.quantity || 1)));
      const svc = db.prepare("SELECT slug FROM services WHERE slug = ?").get(slug);
      if (!svc) return sendError(res, 404, "Service not found.");
      db.prepare(`
        INSERT INTO cart_items (user_id, service_slug, quantity)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id, service_slug) DO UPDATE SET
          quantity = MIN(10, cart_items.quantity + excluded.quantity)
      `).run(user.id, slug, qty);
      return sendJson(res, 200, getCartSnapshot(user.id));
    }

    const cartItemMatch = pathname.match(/^\/api\/cart\/([a-z0-9-]+)$/i);
    if (cartItemMatch && method === "PATCH") {
      const user = requireAuth(req, res);
      if (!user) return;
      const body = await readJsonBody(req);
      const qty = Number(body.quantity);
      if (qty <= 0) {
        db.prepare("DELETE FROM cart_items WHERE user_id = ? AND service_slug = ?").run(user.id, cartItemMatch[1].toLowerCase());
      } else {
        db.prepare("UPDATE cart_items SET quantity = ? WHERE user_id = ? AND service_slug = ?").run(
          Math.min(10, qty), user.id, cartItemMatch[1].toLowerCase()
        );
      }
      return sendJson(res, 200, getCartSnapshot(user.id));
    }

    if (cartItemMatch && method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      db.prepare("DELETE FROM cart_items WHERE user_id = ? AND service_slug = ?").run(user.id, cartItemMatch[1].toLowerCase());
      return sendJson(res, 200, getCartSnapshot(user.id));
    }

    if (pathname === "/api/cart" && method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
      return sendJson(res, 200, getCartSnapshot(user.id));
    }

    if (pathname === "/api/orders" && method === "GET") {
      const user = requireAuth(req, res);
      if (!user) return;
      const rows = db.prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC").all(user.id);
      return sendJson(res, 200, {
        orders: rows.map((o) => ({ ...o, items: JSON.parse(o.items_json || "[]") })),
      });
    }

    if (pathname === "/api/orders/checkout" && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      const body = await readJsonBody(req);
      const cart = getCartSnapshot(user.id);
      if (cart.items.length === 0) return sendError(res, 400, "Your maintenance cart is empty.");

      const couponCode = sanitizeText(body.coupon_code || "", 20).toUpperCase();
      let discount = 0;
      if (couponCode) {
        const rule = COUPONS[couponCode];
        if (!rule) return sendError(res, 400, `Coupon "${couponCode}" is invalid. Try AUTOCARE10 or SMARTCARE15.`);
        discount = rule < 1 ? Math.round(cart.subtotal * rule * 100) / 100 : Math.min(cart.subtotal, rule);
      }

      const discountedSubtotal = Math.max(0, cart.subtotal - discount);
      const gst = Math.round(discountedSubtotal * 0.18 * 100) / 100;
      const total = Math.round((discountedSubtotal + gst) * 100) / 100;
      const methodAllowed = ["UPI", "Card", "Net Banking", "Cash at Service Center"];
      const paymentMethod = methodAllowed.includes(body.payment_method) ? body.payment_method : "UPI";
      const vehicleId = body.vehicle_id ? Number(body.vehicle_id) : null;
      const orderCode = `AC-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(100, 999)}`;

      const result = db.prepare(`
        INSERT INTO orders (order_code, user_id, vehicle_id, subtotal, discount, gst, total, coupon_code, payment_method, payment_status, items_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Paid (Simulated)', ?)
      `).run(orderCode, user.id, vehicleId, cart.subtotal, discount, gst, total, couponCode || null, paymentMethod, JSON.stringify(cart.items));

      // Clear cart and auto-log booked items into maintenance_logs if a vehicle is chosen
      db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
      if (vehicleId) {
        const owns = db.prepare("SELECT id, odometer_km FROM vehicles WHERE id = ? AND user_id = ?").get(vehicleId, user.id);
        if (owns) {
          const today = new Date().toISOString().slice(0, 10);
          const insLog = db.prepare(`
            INSERT INTO maintenance_logs (user_id, vehicle_id, service_slug, service_name, service_date, odometer_km, cost, service_center, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const item of cart.items) {
            insLog.run(user.id, vehicleId, item.service_slug, item.name, today, owns.odometer_km, item.line_total, "AutoCare Online Booking", `Order ${orderCode} (${paymentMethod})`);
          }
        }
      }

      const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(result.lastInsertRowid));
      return sendJson(res, 201, { order: { ...order, items: cart.items }, message: "Maintenance plan booked (simulated payment)." });
    }

    // Community Forum API with Security Controls (Expt 14)
    if (pathname === "/api/posts" && method === "GET") {
      const user = getAuthUser(req);
      const rows = db.prepare(`
        SELECT p.*, u.full_name AS author_name, u.is_verified AS author_verified
        FROM posts p JOIN users u ON u.id = p.user_id
        ORDER BY p.id DESC LIMIT 50
      `).all();

      const likedIds = new Set(
        user ? db.prepare("SELECT post_id FROM post_likes WHERE user_id = ?").all(user.id).map((r) => r.post_id) : []
      );
      const commentsStmt = db.prepare(`
        SELECT c.*, u.full_name AS author_name, u.is_verified AS author_verified
        FROM comments c JOIN users u ON u.id = c.user_id
        WHERE c.post_id = ? ORDER BY c.id ASC
      `);

      const posts = rows.map((p) => ({
        ...p,
        liked_by_me: likedIds.has(p.id),
        can_delete: Boolean(user && user.id === p.user_id),
        comments: commentsStmt.all(p.id).map((c) => ({
          ...c,
          can_delete: Boolean(user && user.id === c.user_id),
        })),
      }));
      return sendJson(res, 200, { posts });
    }

    if (pathname === "/api/posts" && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      if (!checkRateLimit(`post:${user.id}`, 10, 60_000)) {
        return sendError(res, 429, "Posting rate limit reached. Please wait a minute.");
      }
      const body = await readJsonBody(req);
      const title = sanitizeText(body.title, 120);
      const content = sanitizeText(body.body, 1500);
      const category = sanitizeText(body.category || "General", 40);
      if (title.length < 4) return sendError(res, 400, "Title must be at least 4 characters.");
      if (content.length < 10) return sendError(res, 400, "Post message must be at least 10 characters.");

      const result = db.prepare(`
        INSERT INTO posts (user_id, title, category, body, likes_count, reports_count)
        VALUES (?, ?, ?, ?, 0, 0)
      `).run(user.id, title, category, content);
      const post = db.prepare(`
        SELECT p.*, u.full_name AS author_name, u.is_verified AS author_verified
        FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?
      `).get(Number(result.lastInsertRowid));
      return sendJson(res, 201, { post: { ...post, liked_by_me: false, can_delete: true, comments: [] } });
    }

    const postDeleteMatch = pathname.match(/^\/api\/posts\/(\d+)$/);
    if (postDeleteMatch && method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      const pid = Number(postDeleteMatch[1]);
      const existing = db.prepare("SELECT user_id FROM posts WHERE id = ?").get(pid);
      if (!existing) return sendError(res, 404, "Post not found.");
      if (existing.user_id !== user.id) return sendError(res, 403, "You can only delete your own posts.");
      db.prepare("DELETE FROM posts WHERE id = ?").run(pid);
      return sendJson(res, 200, { deleted: true });
    }

    const postLikeMatch = pathname.match(/^\/api\/posts\/(\d+)\/like$/);
    if (postLikeMatch && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      const pid = Number(postLikeMatch[1]);
      const post = db.prepare("SELECT id FROM posts WHERE id = ?").get(pid);
      if (!post) return sendError(res, 404, "Post not found.");
      const existing = db.prepare("SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?").get(pid, user.id);
      if (existing) {
        db.prepare("DELETE FROM post_likes WHERE post_id = ? AND user_id = ?").run(pid, user.id);
        db.prepare("UPDATE posts SET likes_count = MAX(0, likes_count - 1) WHERE id = ?").run(pid);
      } else {
        db.prepare("INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)").run(pid, user.id);
        db.prepare("UPDATE posts SET likes_count = likes_count + 1 WHERE id = ?").run(pid);
      }
      const updated = db.prepare("SELECT likes_count FROM posts WHERE id = ?").get(pid);
      return sendJson(res, 200, { liked: !existing, likes_count: updated.likes_count });
    }

    const postReportMatch = pathname.match(/^\/api\/posts\/(\d+)\/report$/);
    if (postReportMatch && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      const pid = Number(postReportMatch[1]);
      const info = db.prepare("UPDATE posts SET reports_count = reports_count + 1 WHERE id = ?").run(pid);
      if (info.changes === 0) return sendError(res, 404, "Post not found.");
      return sendJson(res, 200, { reported: true, message: "Post flagged for moderation review." });
    }

    const postCommentMatch = pathname.match(/^\/api\/posts\/(\d+)\/comments$/);
    if (postCommentMatch && method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      if (!checkRateLimit(`comment:${user.id}`, 20, 60_000)) {
        return sendError(res, 429, "Comment rate limit reached. Please wait a minute.");
      }
      const pid = Number(postCommentMatch[1]);
      const post = db.prepare("SELECT id FROM posts WHERE id = ?").get(pid);
      if (!post) return sendError(res, 404, "Post not found.");
      const body = await readJsonBody(req);
      const content = sanitizeText(body.body, 600);
      if (content.length < 2) return sendError(res, 400, "Comment cannot be empty.");
      const result = db.prepare("INSERT INTO comments (post_id, user_id, body) VALUES (?, ?, ?)").run(pid, user.id, content);
      const comment = db.prepare(`
        SELECT c.*, u.full_name AS author_name, u.is_verified AS author_verified
        FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?
      `).get(Number(result.lastInsertRowid));
      return sendJson(res, 201, { comment: { ...comment, can_delete: true } });
    }

    const commentDeleteMatch = pathname.match(/^\/api\/comments\/(\d+)$/);
    if (commentDeleteMatch && method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      const cid = Number(commentDeleteMatch[1]);
      const existing = db.prepare("SELECT user_id FROM comments WHERE id = ?").get(cid);
      if (!existing) return sendError(res, 404, "Comment not found.");
      if (existing.user_id !== user.id) return sendError(res, 403, "You can only delete your own comments.");
      db.prepare("DELETE FROM comments WHERE id = ?").run(cid);
      return sendJson(res, 200, { deleted: true });
    }

    // Database Management overview & safe export (Expt 13)
    if (pathname === "/api/db/overview" && method === "GET") {
      const tables = ["users", "services", "vehicles", "tasks", "reminders", "maintenance_logs", "cart_items", "orders", "otps", "posts", "comments"];
      const counts = tables.map((table) => ({
        table,
        rows: db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c,
      }));
      return sendJson(res, 200, {
        engine: "SQLite 3 (Node.js built-in node:sqlite)",
        file: path.basename(DB_PATH),
        tables: counts,
      });
    }

    if (pathname === "/api/db/export" && method === "GET") {
      const user = requireAuth(req, res);
      if (!user) return;
      return sendJson(res, 200, {
        exportedAt: new Date().toISOString(),
        owner: user.email,
        vehicles: db.prepare("SELECT * FROM vehicles WHERE user_id = ?").all(user.id),
        tasks: db.prepare("SELECT * FROM tasks WHERE user_id = ?").all(user.id),
        reminders: db.prepare("SELECT * FROM reminders WHERE user_id = ?").all(user.id),
        maintenance_logs: db.prepare("SELECT * FROM maintenance_logs WHERE user_id = ?").all(user.id),
        orders: db.prepare("SELECT * FROM orders WHERE user_id = ?").all(user.id),
      });
    }

    // Live XML generation endpoint (Expt 5 + 12)
    if (pathname === "/api/xml/records" && method === "GET") {
      const xml = buildLiveXml(getAuthUser(req));
      setSecurityHeaders(res, true);
      res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" });
      res.end(xml);
      return;
    }

    return sendError(res, 404, `API endpoint not found: ${method} ${pathname}`);
  } catch (err) {
    if (err.message === "INVALID_JSON") return sendError(res, 400, "Invalid JSON request body.");
    if (err.message === "BODY_TOO_LARGE") return sendError(res, 413, "Request payload too large.");
    console.error("API error:", err);
    return sendError(res, 500, "Internal server error.");
  }
}

function requestHandler(req, res) {
  const urlObj = new URL(req.url || "/", `http://${req.headers.host || `localhost:${PORT}`}`);
  if (urlObj.pathname.startsWith("/api/")) {
    handleApi(req, res, urlObj);
  } else {
    serveStatic(req, res, urlObj.pathname);
  }
}

const server = http.createServer(requestHandler);

if (require.main === module) {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`AutoCare server running at http://localhost:${PORT}`);
    console.log(`SQLite database initialized at ${DB_PATH}`);
    console.log(`Demo login: demo@autocare.local / AutoCare@2026`);
  });
}

requestHandler.server = server;
requestHandler.requestHandler = requestHandler;
module.exports = requestHandler;
