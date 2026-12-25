const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const DB_PATH =
  process.env.AUTOCARE_DB_PATH ||
  (process.env.VERCEL ? path.join("/tmp", "autocare.db") : path.join(__dirname, "autocare.db"));

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA journal_mode = WAL;");

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== "string" || !stored.includes(":")) return false;
  const [salt, originalHex] = stored.split(":");
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, "hex");
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function hashOtp(otp) {
  return crypto.createHash("sha256").update(String(otp)).digest("hex");
}

function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT 'Tamil Nadu, India',
      role TEXT NOT NULL DEFAULT 'user',
      is_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS services (
      slug TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      icon TEXT NOT NULL,
      description TEXT NOT NULL,
      price REAL NOT NULL,
      duration_mins INTEGER NOT NULL,
      interval_km INTEGER NOT NULL,
      includes_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      brand TEXT NOT NULL,
      model TEXT NOT NULL,
      year INTEGER NOT NULL,
      reg_number TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL DEFAULT 'Black',
      vehicle_type TEXT NOT NULL DEFAULT 'Car',
      fuel_type TEXT NOT NULL DEFAULT 'Petrol',
      transmission TEXT NOT NULL DEFAULT 'Automatic',
      odometer_km INTEGER NOT NULL DEFAULT 0,
      health_score INTEGER NOT NULL DEFAULT 95,
      last_service_date TEXT,
      next_service_date TEXT,
      image_url TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      vehicle_id INTEGER,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High')),
      due_date TEXT,
      target_km INTEGER,
      estimated_cost REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      completed INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      vehicle_id INTEGER,
      title TEXT NOT NULL,
      due_date TEXT NOT NULL,
      reminder_type TEXT NOT NULL DEFAULT 'Service',
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Snoozed', 'Done')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS maintenance_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      vehicle_id INTEGER NOT NULL,
      service_slug TEXT,
      service_name TEXT NOT NULL,
      service_date TEXT NOT NULL,
      odometer_km INTEGER NOT NULL DEFAULT 0,
      cost REAL NOT NULL DEFAULT 0,
      service_center TEXT NOT NULL DEFAULT 'AutoCare Authorized Center',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      service_slug TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1 AND quantity <= 10),
      added_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, service_slug),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (service_slug) REFERENCES services(slug) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      vehicle_id INTEGER,
      subtotal REAL NOT NULL,
      discount REAL NOT NULL DEFAULT 0,
      gst REAL NOT NULL,
      total REAL NOT NULL,
      coupon_code TEXT,
      payment_method TEXT NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Paid (Simulated)',
      items_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS otps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      target TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'email',
      otp_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      expires_at INTEGER NOT NULL,
      consumed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      body TEXT NOT NULL,
      likes_count INTEGER NOT NULL DEFAULT 0,
      reports_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS post_likes (
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  seedServices();
  seedDemoData();
}

function seedServices() {
  const services = [
    {
      slug: "oil",
      name: "Oil Change",
      category: "Engine",
      icon: "🛢️",
      description: "Full synthetic engine oil replacement, filter inspection, and lubrication check.",
      price: 1500,
      duration_mins: 45,
      interval_km: 10000,
      includes: ["Old engine oil drain", "Fresh synthetic engine oil", "Oil filter replacement", "Lubrication & leak check"],
    },
    {
      slug: "tyre",
      name: "Tyre Service",
      category: "Wheels",
      icon: "🛞",
      description: "Tyre pressure balancing, tread depth inspection, rotation, and wheel alignment check.",
      price: 800,
      duration_mins: 40,
      interval_km: 8000,
      includes: ["Nitrogen/air pressure calibration", "Tread wear inspection", "Wheel alignment check", "4-wheel rotation"],
    },
    {
      slug: "brake",
      name: "Brake Inspection",
      category: "Safety",
      icon: "🛑",
      description: "Complete braking system diagnostics covering pads, rotors, calipers, and brake fluid.",
      price: 1200,
      duration_mins: 60,
      interval_km: 15000,
      includes: ["Brake pad thickness check", "Rotor & caliper inspection", "Brake fluid level & moisture test", "Road brake test"],
    },
    {
      slug: "battery",
      name: "Battery Service",
      category: "Electrical",
      icon: "🔋",
      description: "Battery health load test, alternator charging check, and terminal corrosion cleaning.",
      price: 500,
      duration_mins: 25,
      interval_km: 20000,
      includes: ["Battery health & CCA load test", "Voltage & alternator check", "Terminal cleaning & grease", "Cable inspection"],
    },
    {
      slug: "engine",
      name: "Engine Service",
      category: "Engine",
      icon: "⚙️",
      description: "OBD-II engine diagnostics, spark plug check, coolant top-up, and performance tuning.",
      price: 2500,
      duration_mins: 120,
      interval_km: 20000,
      includes: ["OBD-II diagnostic scan", "Coolant & fluid inspection", "Air filter cleaning", "Spark plug & belt check"],
    },
    {
      slug: "full",
      name: "Full Car Service",
      category: "Complete Care",
      icon: "🚘",
      description: "Comprehensive 40-point vehicle maintenance covering engine, brakes, tyres, fluids, and safety.",
      price: 4000,
      duration_mins: 180,
      interval_km: 15000,
      includes: ["Oil & filter replacement", "Complete brake & suspension check", "Tyre alignment & rotation", "Battery, AC & 40-point safety scan"],
    },
    {
      slug: "ac",
      name: "AC Service",
      category: "Comfort",
      icon: "❄️",
      description: "Air conditioning cooling efficiency test, cabin filter replacement, and vent sanitization.",
      price: 1000,
      duration_mins: 50,
      interval_km: 12000,
      includes: ["Cooling vent temperature test", "Cabin air filter cleaning", "Refrigerant pressure check", "Anti-bacterial vent sanitizing"],
    },
    {
      slug: "wash",
      name: "Car Washing",
      category: "Detailing",
      icon: "✨",
      description: "Foam exterior wash, underbody rinse, interior vacuuming, and dashboard conditioning.",
      price: 600,
      duration_mins: 45,
      interval_km: 2000,
      includes: ["Snow foam exterior wash", "Underbody & wheel arch rinse", "Interior vacuum & wipe down", "Tyre dressing & glass polish"],
    },
    {
      slug: "inspection",
      name: "General Inspection",
      category: "Safety",
      icon: "🔍",
      description: "Multi-point health assessment for lights, wipers, horn, steering, fluids, and road safety.",
      price: 700,
      duration_mins: 35,
      interval_km: 10000,
      includes: ["All lights & electrical check", "Wiper & washer fluid inspection", "Steering & suspension visual check", "Digital health report"],
    },
  ];

  const stmt = db.prepare(`
    INSERT INTO services (slug, name, category, icon, description, price, duration_mins, interval_km, includes_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      icon = excluded.icon,
      description = excluded.description,
      price = excluded.price,
      duration_mins = excluded.duration_mins,
      interval_km = excluded.interval_km,
      includes_json = excluded.includes_json
  `);

  for (const s of services) {
    stmt.run(s.slug, s.name, s.category, s.icon, s.description, s.price, s.duration_mins, s.interval_km, JSON.stringify(s.includes));
  }
}

function seedDemoData() {
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get("demo@autocare.local");
  if (existing) return;

  const demoUser = db.prepare(`
    INSERT INTO users (full_name, email, phone, password_hash, location, role, is_verified)
    VALUES (?, ?, ?, ?, ?, 'user', 1)
  `).run(
    "Aarav Sharma",
    "demo@autocare.local",
    "9876543210",
    hashPassword("AutoCare@2026"),
    "Chennai, Tamil Nadu"
  );
  const demoId = Number(demoUser.lastInsertRowid);

  const secondUser = db.prepare(`
    INSERT INTO users (full_name, email, phone, password_hash, location, role, is_verified)
    VALUES (?, ?, ?, ?, ?, 'user', 1)
  `).run(
    "Priya Nair",
    "priya@autocare.local",
    "9876501234",
    hashPassword("AutoCare@2026"),
    "Coimbatore, Tamil Nadu"
  );
  const priyaId = Number(secondUser.lastInsertRowid);

  const insertVehicle = db.prepare(`
    INSERT INTO vehicles (
      user_id, brand, model, year, reg_number, color, vehicle_type, fuel_type,
      transmission, odometer_km, health_score, last_service_date, next_service_date, image_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const v1 = Number(
    insertVehicle.run(
      demoId, "Porsche", "911 Carrera", 2024, "TN-01-AC-0911", "Jet Black", "Car",
      "Petrol", "Automatic", 12500, 95, "2026-12-01", "2027-03-01",
      "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=1200&auto=format&fit=crop"
    ).lastInsertRowid
  );

  const v2 = Number(
    insertVehicle.run(
      demoId, "Hyundai", "Creta SX", 2023, "TN-09-CR-4421", "Phantom White", "SUV",
      "Diesel", "Automatic", 28400, 86, "2026-10-15", "2027-01-15",
      "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=1200&auto=format&fit=crop"
    ).lastInsertRowid
  );

  const v3 = Number(
    insertVehicle.run(
      priyaId, "Royal Enfield", "Classic 350", 2025, "TN-37-RE-3500", "Stealth Black", "Motorcycle",
      "Petrol", "Manual", 6200, 92, "2026-11-10", "2027-02-10",
      "https://images.unsplash.com/photo-1558981806-ec527fa84c39?w=1200&auto=format&fit=crop"
    ).lastInsertRowid
  );

  const insertTask = db.prepare(`
    INSERT INTO tasks (user_id, vehicle_id, title, category, priority, due_date, target_km, estimated_cost, notes, completed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertTask.run(demoId, v1, "Synthetic Oil & Filter Change", "Engine", "High", "2027-01-10", 15000, 1500, "Use 0W-40 approved oil", 0);
  insertTask.run(demoId, v1, "Check Tyre Pressure & Alignment", "Wheels", "Medium", "2026-12-30", 13000, 800, "Before weekend highway trip", 0);
  insertTask.run(demoId, v2, "Brake Pad Replacement Check", "Safety", "High", "2026-12-20", 29000, 1200, "Front pads sounded slightly squeaky", 0);
  insertTask.run(demoId, v2, "Cabin AC Filter Sanitization", "Comfort", "Low", "2027-02-05", 32000, 1000, "Seasonal dust cleaning", 0);
  insertTask.run(demoId, v1, "Battery Voltage Diagnostic", "Electrical", "Medium", "2026-12-01", 12500, 500, "Completed during last service", 1);

  const insertReminder = db.prepare(`
    INSERT INTO reminders (user_id, vehicle_id, title, due_date, reminder_type, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertReminder.run(demoId, v1, "Quarterly Engine Oil Check", "2027-01-10", "Service", "Active");
  insertReminder.run(demoId, v2, "Pollution Under Control (PUC) Renewal", "2027-01-18", "Document", "Active");
  insertReminder.run(demoId, v1, "Comprehensive Insurance Renewal", "2027-04-02", "Insurance", "Active");

  const insertLog = db.prepare(`
    INSERT INTO maintenance_logs (user_id, vehicle_id, service_slug, service_name, service_date, odometer_km, cost, service_center, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertLog.run(demoId, v1, "full", "Full Car Service", "2026-12-01", 12500, 4000, "AutoCare Hub Chennai", "All 40 checkpoints passed");
  insertLog.run(demoId, v1, "tyre", "Tyre Service", "2026-09-12", 9800, 800, "AutoCare Hub Chennai", "Nitrogen filled to 33 PSI");
  insertLog.run(demoId, v2, "oil", "Oil Change", "2026-10-15", 26800, 1500, "AutoCare Express Anna Nagar", "Changed oil + air filter");
  insertLog.run(priyaId, v3, "inspection", "General Inspection", "2026-11-10", 5900, 700, "AutoCare Moto Coimbatore", "Chain lubed and tensioned");

  const insertPost = db.prepare(`
    INSERT INTO posts (user_id, title, category, body, likes_count)
    VALUES (?, ?, ?, ?, ?)
  `);
  const p1 = Number(
    insertPost.run(
      demoId,
      "Best interval for synthetic oil changes in Indian summer?",
      "Engine Care",
      "I drive mostly in city stop-and-go traffic in Chennai. Do you folks stick to the 10,000 km manual limit or swap oil closer to 7,500 km?",
      3
    ).lastInsertRowid
  );
  const p2 = Number(
    insertPost.run(
      priyaId,
      "Monsoon brake pad & tyre tread checklist",
      "Safety Tips",
      "Quick reminder before heavy rains: verify at least 3 mm tyre tread depth, inspect wiper blades, and flush brake fluid if it has been over 2 years.",
      5
    ).lastInsertRowid
  );

  const insertComment = db.prepare(`
    INSERT INTO comments (post_id, user_id, body) VALUES (?, ?, ?)
  `);
  insertComment.run(p1, priyaId, "For heavy city idling and heat, 8,000 km or 6 months has kept my engine noticeably smoother.");
  insertComment.run(p2, demoId, "Great checklist! Checking headlight leveling before monsoon night drives also helps a ton.");
}

module.exports = {
  db,
  DB_PATH,
  initDatabase,
  hashPassword,
  verifyPassword,
  hashOtp,
};
