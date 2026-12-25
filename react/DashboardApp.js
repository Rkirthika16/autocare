// Experiment 10: React Responsive Maintenance Dashboard + Interactive Cart
(function () {
  if (!window.React || !window.ReactDOM) {
    const root = document.getElementById("react-dashboard-root");
    if (root) {
      root.innerHTML = '<div class="panel"><h2>React Runtime Unavailable</h2><p style="color:var(--muted)">Connect to the internet so React 18 can load from unpkg.com, then refresh this page.</p></div>';
    }
    return;
  }

  const { createElement: h, useState, useEffect, useMemo, useCallback } = window.React;
  const API = window.AutoCareAPI;

  const FALLBACK_SERVICES = [
    { slug: "oil", name: "Oil Change", category: "Engine", icon: "🛢️", description: "Full synthetic engine oil replacement and filter check.", price: 1500, duration_mins: 45 },
    { slug: "tyre", name: "Tyre Service", category: "Wheels", icon: "🛞", description: "Tyre pressure calibration and wheel alignment.", price: 800, duration_mins: 40 },
    { slug: "brake", name: "Brake Inspection", category: "Safety", icon: "🛑", description: "Brake pads, rotors, and brake fluid diagnostics.", price: 1200, duration_mins: 60 },
    { slug: "battery", name: "Battery Service", category: "Electrical", icon: "🔋", description: "Battery health load test and terminal cleaning.", price: 500, duration_mins: 25 },
    { slug: "engine", name: "Engine Service", category: "Engine", icon: "⚙️", description: "OBD-II diagnostic scan and engine tuning.", price: 2500, duration_mins: 120 },
    { slug: "full", name: "Full Car Service", category: "Complete Care", icon: "🚘", description: "Comprehensive 40-point vehicle maintenance.", price: 4000, duration_mins: 180 },
    { slug: "ac", name: "AC Service", category: "Comfort", icon: "❄️", description: "Cooling test, filter clean, vent sanitizing.", price: 1000, duration_mins: 50 },
    { slug: "wash", name: "Car Washing", category: "Detailing", icon: "✨", description: "Foam wash, underbody rinse, interior clean.", price: 600, duration_mins: 45 },
    { slug: "inspection", name: "General Inspection", category: "Safety", icon: "🔍", description: "Multi-point lights, wipers, and safety check.", price: 700, duration_mins: 35 }
  ];

  function DashboardApp() {
    const [user, setUser] = useState(null);
    const [vehicles, setVehicles] = useState([]);
    const [selectedVehicleId, setSelectedVehicleId] = useState(null);
    const [services, setServices] = useState(FALLBACK_SERVICES);
    const [tasks, setTasks] = useState([]);
    const [reminders, setReminders] = useState([]);
    const [cart, setCart] = useState({ items: [], count: 0, subtotal: 0, gst: 0, total: 0 });
    const [category, setCategory] = useState("All");
    const [search, setSearch] = useState("");
    const [loading, setLoading] = useState(true);

    const loadAll = useCallback(async () => {
      if (API.isFileProtocol()) {
        setLoading(false);
        return;
      }
      try {
        const [me, veh, svc, tsk, rem, crt] = await Promise.all([
          API.get("/api/auth/me"),
          API.get("/api/vehicles"),
          API.get("/api/services"),
          API.get("/api/tasks"),
          API.get("/api/reminders"),
          API.get("/api/cart")
        ]);
        setUser(me.authenticated ? me.user : null);
        const vehList = veh.vehicles || [];
        setVehicles(vehList);
        if (vehList.length && !selectedVehicleId) setSelectedVehicleId(vehList[0].id);
        if (svc.services && svc.services.length) setServices(svc.services);
        setTasks(tsk.tasks || []);
        setReminders(rem.reminders || []);
        setCart(crt);
        API.notifyCartUpdated(crt);
      } catch (err) {
        API.showToast(err.message, "error");
      } finally {
        setLoading(false);
      }
    }, [selectedVehicleId]);

    useEffect(() => {
      loadAll();
    }, [loadAll]);

    const activeVehicle = useMemo(
      () => vehicles.find(v => v.id === selectedVehicleId) || vehicles[0] || null,
      [vehicles, selectedVehicleId]
    );

    const categories = useMemo(
      () => ["All", ...Array.from(new Set(services.map(s => s.category)))],
      [services]
    );

    const filteredServices = useMemo(() => {
      const q = search.trim().toLowerCase();
      return services.filter(s => {
        const catOk = category === "All" || s.category === category;
        const qOk = !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q);
        return catOk && qOk;
      });
    }, [services, category, search]);

    const pendingTasksCount = useMemo(() => tasks.filter(t => !t.completed).length, [tasks]);
    const activeRemindersCount = useMemo(() => reminders.filter(r => r.status === "Active").length, [reminders]);

    const addToCart = async (service) => {
      try {
        const nextCart = await API.post("/api/cart", { service_slug: service.slug, quantity: 1 });
        setCart(nextCart);
        API.notifyCartUpdated(nextCart);
        API.showToast(`${service.name} added to cart!`, "success");
      } catch (err) {
        if (err.status === 401) {
          API.showToast("Please sign in to save items to your cart.", "warn");
          setTimeout(() => { window.location.href = "login.html?next=dashboard.html"; }, 900);
        } else {
          API.showToast(err.message, "error");
        }
      }
    };

    const updateCartQty = async (slug, qty) => {
      try {
        const nextCart = await API.patch(`/api/cart/${encodeURIComponent(slug)}`, { quantity: qty });
        setCart(nextCart);
        API.notifyCartUpdated(nextCart);
      } catch (err) {
        API.showToast(err.message, "error");
      }
    };

    const removeCartItem = async (slug) => {
      try {
        const nextCart = await API.del(`/api/cart/${encodeURIComponent(slug)}`);
        setCart(nextCart);
        API.notifyCartUpdated(nextCart);
      } catch (err) {
        API.showToast(err.message, "error");
      }
    };

    if (loading) {
      return h("div", { className: "panel" }, h("p", { style: { color: "var(--muted)" } }, "Loading React Dashboard..."));
    }

    return h("div", null,
      // Header
      h("div", { className: "page-header" },
        h("div", null,
          h("p", { className: "tagline" }, "EXPERIMENT 10 · REACT RESPONSIVE UI + CART"),
          h("h1", null, "Maintenance ", h("span", null, "Dashboard")),
          h("p", null, user
            ? `Welcome back, ${user.full_name}. Connected live to SQLite via /api/* endpoints.`
            : "Viewing live demo preview. Sign in to manage your personal garage, cart, and tasks.")
        ),
        h("div", { className: "card-actions" },
          !user && h("a", { href: "login.html?next=dashboard.html", className: "btn btn-sm" }, "Sign In"),
          h("a", { href: "checklist.html", className: "outline-btn btn-sm" }, `To-Do List (${pendingTasksCount})`),
          h("a", { href: "cart.html", className: "btn btn-sm" }, `Checkout (${cart.count || 0})`)
        )
      ),

      // KPI Grid
      h("div", { className: "grid-4", style: { marginBottom: "24px" } },
        h("div", { className: "stat-card" },
          h("h3", null, String(vehicles.length)),
          h("p", null, "Vehicles Tracked")
        ),
        h("div", { className: "stat-card" },
          h("h3", null, activeVehicle ? `${activeVehicle.health_score}%` : "—"),
          h("p", null, "Selected Vehicle Health")
        ),
        h("div", { className: "stat-card" },
          h("h3", null, String(pendingTasksCount)),
          h("p", null, "Pending Tasks")
        ),
        h("div", { className: "stat-card" },
          h("h3", null, String(activeRemindersCount)),
          h("p", null, "Active Reminders")
        )
      ),

      // Main Responsive Layout: Left content + Right Interactive Cart
      h("div", { className: "dashboard-layout" },
        h("div", null,
          // Vehicle Selector & Summary
          vehicles.length > 0 && h("div", { className: "panel", style: { marginBottom: "22px" } },
            h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "14px" } },
              h("h2", { style: { margin: 0 } }, "Active Vehicle"),
              h("div", { className: "chip-row", style: { margin: 0 } },
                vehicles.map(v =>
                  h("button", {
                    key: v.id,
                    type: "button",
                    className: "chip" + (activeVehicle && v.id === activeVehicle.id ? " active" : ""),
                    onClick: () => setSelectedVehicleId(v.id)
                  }, `${v.brand} ${v.model}`)
                )
              )
            ),
            activeVehicle && h("div", { style: { display: "flex", gap: "24px", alignItems: "center", flexWrap: "wrap" } },
              h("div", {
                className: "health-meter",
                style: {
                  width: "120px",
                  height: "120px",
                  background: `conic-gradient(var(--accent) 0% ${activeVehicle.health_score}%, #20354a ${activeVehicle.health_score}% 100%)`
                }
              },
                h("div", { className: "meter-content", style: { width: "100px", height: "100px" } },
                  h("h2", { style: { fontSize: "26px", margin: 0 } }, `${activeVehicle.health_score}%`),
                  h("p", { style: { fontSize: "10px" } }, "Health")
                )
              ),
              h("div", { style: { flex: 1, minWidth: "200px" } },
                h("h3", { style: { fontSize: "22px", marginBottom: "4px" } }, `${activeVehicle.brand} ${activeVehicle.model} (${activeVehicle.year})`),
                h("p", { style: { color: "var(--muted)", fontSize: "14px" } }, `${activeVehicle.reg_number} · ${activeVehicle.fuel_type} · ${activeVehicle.transmission}`),
                h("p", { style: { color: "var(--muted)", fontSize: "14px", marginTop: "6px" } },
                  `Odometer: ${Number(activeVehicle.odometer_km || 0).toLocaleString("en-IN")} km · Next Service: ${activeVehicle.next_service_date || "TBD"}`
                )
              )
            )
          ),

          // Service Catalogue inside React Dashboard
          h("div", { className: "panel", style: { marginBottom: "22px" } },
            h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "14px" } },
              h("h2", { style: { margin: 0 } }, "Quick Service Booking"),
              h("input", {
                type: "text",
                placeholder: "Search services...",
                value: search,
                onChange: e => setSearch(e.target.value),
                style: { maxWidth: "240px" }
              })
            ),
            h("div", { className: "chip-row" },
              categories.map(cat =>
                h("button", {
                  key: cat,
                  type: "button",
                  className: "chip" + (cat === category ? " active" : ""),
                  onClick: () => setCategory(cat)
                }, cat)
              )
            ),
            h("div", { className: "grid-2" },
              filteredServices.map(s =>
                h("div", { key: s.slug, className: "feature-card", style: { padding: "18px" } },
                  h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } },
                    h("span", { style: { fontSize: "28px" } }, s.icon),
                    h("span", { className: "status-pill status-info" }, s.category)
                  ),
                  h("h3", { style: { fontSize: "17px" } }, s.name),
                  h("p", { style: { fontSize: "13px" } }, s.description),
                  h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "6px" } },
                    h("strong", { style: { fontSize: "18px" } }, API.formatINR(s.price)),
                    h("button", { type: "button", className: "btn btn-sm", onClick: () => addToCart(s) }, "+ Add")
                  )
                )
              )
            )
          ),

          // Upcoming Reminders Preview
          h("div", { className: "panel" },
            h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" } },
              h("h2", { style: { margin: 0 } }, "Upcoming Reminders"),
              h("a", { href: "checklist.html", className: "outline-btn btn-sm" }, "Manage All →")
            ),
            reminders.length === 0
              ? h("p", { style: { color: "var(--muted)" } }, "No active reminders.")
              : reminders.slice(0, 4).map(r =>
                  h("div", { key: r.id, className: "todo-item" },
                    h("div", null,
                      h("div", { className: "todo-title" }, r.title),
                      h("div", { className: "todo-meta" }, `${r.vehicle_name || "All Vehicles"} · Due ${r.due_date} · ${r.reminder_type}`)
                    ),
                    h("span", { className: "status-pill " + (r.status === "Done" ? "status-ok" : "status-warn") }, r.status)
                  )
                )
          )
        ),

        // Interactive React Cart Drawer
        h("aside", { className: "panel sticky-card" },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" } },
            h("h2", { style: { margin: 0 } }, "🛒 Live Cart"),
            h("span", { className: "status-pill status-info" }, `${cart.count || 0} item(s)`)
          ),
          (!cart.items || cart.items.length === 0)
            ? h("p", { style: { color: "var(--muted)", fontSize: "14px", padding: "14px 0" } },
                user ? "Your cart is empty. Click \"+ Add\" on any service card." : "Sign in to persist items in your maintenance cart.")
            : h("div", null,
                cart.items.map(item =>
                  h("div", { key: item.service_slug, style: { padding: "12px 0", borderBottom: "1px solid #1e3449" } },
                    h("div", { style: { display: "flex", justifyContent: "space-between", gap: "8px" } },
                      h("strong", { style: { fontSize: "14px" } }, `${item.icon} ${item.name}`),
                      h("span", { style: { color: "var(--accent)", fontWeight: 700, fontSize: "14px" } }, API.formatINR(item.line_total))
                    ),
                    h("div", { style: { display: "flex", alignItems: "center", gap: "8px", marginTop: "8px" } },
                      h("button", { type: "button", className: "outline-btn btn-sm", style: { padding: "2px 9px" }, onClick: () => updateCartQty(item.service_slug, item.quantity - 1) }, "−"),
                      h("span", { style: { fontSize: "13px", minWidth: "18px", textAlign: "center" } }, String(item.quantity)),
                      h("button", { type: "button", className: "outline-btn btn-sm", style: { padding: "2px 9px" }, onClick: () => updateCartQty(item.service_slug, item.quantity + 1) }, "+"),
                      h("button", { type: "button", className: "btn-danger", style: { marginLeft: "auto", padding: "3px 9px", fontSize: "12px" }, onClick: () => removeCartItem(item.service_slug) }, "Remove")
                    )
                  )
                ),
                h("div", { style: { marginTop: "14px" } },
                  h("div", { className: "detail-row" }, h("p", null, "Subtotal"), h("strong", null, API.formatINR(cart.subtotal))),
                  h("div", { className: "detail-row" }, h("p", null, "GST (18%)"), h("strong", null, API.formatINR(cart.gst))),
                  h("div", { className: "detail-row", style: { fontSize: "17px" } },
                    h("p", { style: { color: "#fff", fontWeight: 700 } }, "Total"),
                    h("strong", { style: { color: "var(--accent)" } }, API.formatINR(cart.total))
                  )
                )
              ),
          h("a", { href: "cart.html", className: "btn", style: { width: "100%", marginTop: "16px" } }, "Proceed to Payment →")
        )
      )
    );
  }

  const rootEl = document.getElementById("react-dashboard-root");
  if (rootEl) {
    window.ReactDOM.createRoot(rootEl).render(h(DashboardApp));
  }
})();
