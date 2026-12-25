// Experiment 15: Maintenance To-Do List & Reminders in React
(function () {
  if (!window.React || !window.ReactDOM) {
    const root = document.getElementById("react-checklist-root");
    if (root) {
      root.innerHTML = '<div class="panel"><h2>React Runtime Unavailable</h2><p style="color:var(--muted)">Connect to the internet so React 18 can load from unpkg.com, then refresh this page.</p></div>';
    }
    return;
  }

  const { createElement: h, useState, useEffect, useMemo, useCallback } = window.React;
  const API = window.AutoCareAPI;

  function isOverdue(task) {
    if (task.completed || !task.due_date) return false;
    const today = new Date().toISOString().slice(0, 10);
    return task.due_date < today;
  }

  function ChecklistApp() {
    const [user, setUser] = useState(null);
    const [vehicles, setVehicles] = useState([]);
    const [tasks, setTasks] = useState([]);
    const [reminders, setReminders] = useState([]);
    const [filter, setFilter] = useState("All");
    const [search, setSearch] = useState("");
    const [title, setTitle] = useState("");
    const [category, setCategory] = useState("Engine");
    const [priority, setPriority] = useState("Medium");
    const [dueDate, setDueDate] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
    const [targetKm, setTargetKm] = useState("");
    const [estimatedCost, setEstimatedCost] = useState("");
    const [vehicleId, setVehicleId] = useState("");
    const [remTitle, setRemTitle] = useState("");
    const [remDate, setRemDate] = useState(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
    const [remType, setRemType] = useState("Service");
    const [loading, setLoading] = useState(true);

    const loadAll = useCallback(async () => {
      if (API.isFileProtocol()) {
        setLoading(false);
        return;
      }
      try {
        const [me, veh, tsk, rem] = await Promise.all([
          API.get("/api/auth/me"),
          API.get("/api/vehicles"),
          API.get("/api/tasks"),
          API.get("/api/reminders")
        ]);
        setUser(me.authenticated ? me.user : null);
        const vehList = veh.vehicles || [];
        setVehicles(vehList);
        if (vehList.length && !vehicleId) setVehicleId(String(vehList[0].id));
        setTasks(tsk.tasks || []);
        setReminders(rem.reminders || []);
      } catch (err) {
        API.showToast(err.message, "error");
      } finally {
        setLoading(false);
      }
    }, [vehicleId]);

    useEffect(() => { loadAll(); }, [loadAll]);

    const stats = useMemo(() => {
      const total = tasks.length;
      const done = tasks.filter(t => t.completed).length;
      const overdue = tasks.filter(isOverdue).length;
      const estRemaining = tasks.filter(t => !t.completed).reduce((sum, t) => sum + Number(t.estimated_cost || 0), 0);
      const pct = total ? Math.round((done / total) * 100) : 0;
      return { total, done, overdue, estRemaining, pct };
    }, [tasks]);

    const visibleTasks = useMemo(() => {
      const q = search.trim().toLowerCase();
      return tasks.filter(t => {
        if (filter === "Upcoming" && (t.completed || isOverdue(t))) return false;
        if (filter === "Overdue" && !isOverdue(t)) return false;
        if (filter === "Completed" && !t.completed) return false;
        if (filter === "High" && t.priority !== "High") return false;
        if (q && !t.title.toLowerCase().includes(q) && !(t.category || "").toLowerCase().includes(q)) return false;
        return true;
      });
    }, [tasks, filter, search]);

    const addTask = async (e) => {
      e.preventDefault();
      if (!title.trim()) return;
      try {
        await API.post("/api/tasks", {
          title: title.trim(),
          category,
          priority,
          due_date: dueDate || null,
          target_km: targetKm ? Number(targetKm) : null,
          estimated_cost: estimatedCost ? Number(estimatedCost) : 0,
          vehicle_id: vehicleId ? Number(vehicleId) : null
        });
        setTitle("");
        setTargetKm("");
        setEstimatedCost("");
        API.showToast("Maintenance task added!", "success");
        loadAll();
      } catch (err) {
        API.showToast(err.message, err.status === 401 ? "warn" : "error");
      }
    };

    const toggleTask = async (task) => {
      try {
        await API.patch(`/api/tasks/${task.id}`, { completed: !task.completed });
        loadAll();
      } catch (err) {
        API.showToast(err.message, err.status === 401 ? "warn" : "error");
      }
    };

    const deleteTask = async (taskId) => {
      try {
        await API.del(`/api/tasks/${taskId}`);
        API.showToast("Task deleted.", "info");
        loadAll();
      } catch (err) {
        API.showToast(err.message, err.status === 401 ? "warn" : "error");
      }
    };

    const addReminder = async (e) => {
      e.preventDefault();
      if (!remTitle.trim() || !remDate) return;
      try {
        await API.post("/api/reminders", {
          title: remTitle.trim(),
          due_date: remDate,
          reminder_type: remType,
          vehicle_id: vehicleId ? Number(vehicleId) : null
        });
        setRemTitle("");
        API.showToast("Reminder scheduled!", "success");
        loadAll();
      } catch (err) {
        API.showToast(err.message, err.status === 401 ? "warn" : "error");
      }
    };

    const toggleReminderStatus = async (r) => {
      const next = r.status === "Done" ? "Active" : "Done";
      try {
        await API.patch(`/api/reminders/${r.id}`, { status: next });
        loadAll();
      } catch (err) {
        API.showToast(err.message, err.status === 401 ? "warn" : "error");
      }
    };

    const deleteReminder = async (id) => {
      try {
        await API.del(`/api/reminders/${id}`);
        loadAll();
      } catch (err) {
        API.showToast(err.message, err.status === 401 ? "warn" : "error");
      }
    };

    if (loading) {
      return h("div", { className: "panel" }, h("p", { style: { color: "var(--muted)" } }, "Loading React Maintenance To-Do List..."));
    }

    return h("div", null,
      h("div", { className: "page-header" },
        h("div", null,
          h("p", { className: "tagline" }, "EXPERIMENT 15 · TO-DO LIST IN REACT"),
          h("h1", null, "Maintenance ", h("span", null, "Checklist & Reminders")),
          h("p", null, user
            ? "Track upcoming maintenance tasks, due dates, priorities, and automated reminders synced with SQLite."
            : "Viewing demo preview tasks. Sign in to create, complete, and delete your own maintenance checklist.")
        ),
        !user && h("a", { href: "login.html?next=checklist.html", className: "btn btn-sm" }, "Sign In to Edit")
      ),

      // Progress Stats
      h("div", { className: "grid-4", style: { marginBottom: "22px" } },
        h("div", { className: "stat-card" }, h("h3", null, `${stats.done}/${stats.total}`), h("p", null, "Completed Tasks")),
        h("div", { className: "stat-card" }, h("h3", { style: { color: stats.overdue ? "#fca5a5" : "var(--accent)" } }, String(stats.overdue)), h("p", null, "Overdue")),
        h("div", { className: "stat-card" }, h("h3", null, API.formatINR(stats.estRemaining)), h("p", null, "Estimated Remaining Cost")),
        h("div", { className: "stat-card" }, h("h3", null, `${stats.pct}%`), h("p", null, "Completion Progress"))
      ),

      h("div", { className: "panel", style: { marginBottom: "22px", padding: "18px 22px" } },
        h("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "13px", color: "var(--muted)" } },
          h("span", null, "Overall Maintenance Completion"),
          h("strong", { style: { color: "var(--accent)" } }, `${stats.pct}%`)
        ),
        h("div", { className: "progress-bar" },
          h("div", { className: "progress-fill", style: { width: `${stats.pct}%` } })
        )
      ),

      h("div", { className: "dashboard-layout" },
        // Left: Task Form + List
        h("div", null,
          h("form", { className: "panel", style: { marginBottom: "22px" }, onSubmit: addTask },
            h("h2", null, "+ Add Maintenance Task"),
            h("div", { className: "form-grid" },
              h("div", { className: "form-group" },
                h("label", null, "Task Title"),
                h("input", { type: "text", value: title, onChange: e => setTitle(e.target.value), placeholder: "e.g. Rotate tyres & balance wheels", required: true })
              ),
              h("div", { className: "form-group" },
                h("label", null, "Vehicle"),
                h("select", { value: vehicleId, onChange: e => setVehicleId(e.target.value) },
                  h("option", { value: "" }, "General / All Vehicles"),
                  vehicles.map(v => h("option", { key: v.id, value: String(v.id) }, `${v.brand} ${v.model}`))
                )
              ),
              h("div", { className: "form-group" },
                h("label", null, "Category"),
                h("select", { value: category, onChange: e => setCategory(e.target.value) },
                  ["Engine", "Wheels", "Safety", "Electrical", "Comfort", "Detailing", "General"].map(c => h("option", { key: c }, c))
                )
              ),
              h("div", { className: "form-group" },
                h("label", null, "Priority"),
                h("select", { value: priority, onChange: e => setPriority(e.target.value) },
                  ["High", "Medium", "Low"].map(p => h("option", { key: p }, p))
                )
              ),
              h("div", { className: "form-group" },
                h("label", null, "Due Date"),
                h("input", { type: "date", value: dueDate, onChange: e => setDueDate(e.target.value) })
              ),
              h("div", { className: "form-group" },
                h("label", null, "Estimated Cost (₹)"),
                h("input", { type: "number", min: 0, value: estimatedCost, onChange: e => setEstimatedCost(e.target.value), placeholder: "e.g. 1200" })
              )
            ),
            h("div", { className: "form-group" },
              h("label", null, "Target Odometer km (Optional)"),
              h("input", { type: "number", min: 0, value: targetKm, onChange: e => setTargetKm(e.target.value), placeholder: "e.g. 20000" })
            ),
            h("button", { type: "submit", className: "btn" }, "Add to Checklist")
          ),

          h("div", { className: "panel" },
            h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "14px" } },
              h("h2", { style: { margin: 0 } }, "Tasks"),
              h("input", { type: "text", placeholder: "Search tasks...", value: search, onChange: e => setSearch(e.target.value), style: { maxWidth: "220px" } })
            ),
            h("div", { className: "chip-row" },
              ["All", "Upcoming", "Overdue", "High", "Completed"].map(f =>
                h("button", {
                  key: f,
                  type: "button",
                  className: "chip" + (filter === f ? " active" : ""),
                  onClick: () => setFilter(f)
                }, f)
              )
            ),
            visibleTasks.length === 0
              ? h("p", { style: { color: "var(--muted)" } }, "No tasks match the current filter.")
              : visibleTasks.map(task => {
                  const overdue = isOverdue(task);
                  const priClass = task.priority === "High" ? "status-danger" : task.priority === "Medium" ? "status-warn" : "status-ok";
                  return h("div", { key: task.id, className: "todo-item" + (task.completed ? " completed" : "") },
                    h("div", { style: { display: "flex", gap: "12px", alignItems: "flex-start", flex: 1 } },
                      h("input", {
                        type: "checkbox",
                        checked: Boolean(task.completed),
                        onChange: () => toggleTask(task),
                        style: { width: "18px", height: "18px", marginTop: "3px", cursor: "pointer" }
                      }),
                      h("div", null,
                        h("div", { className: "todo-title" }, task.title),
                        h("div", { className: "todo-meta" },
                          h("span", { className: `status-pill ${priClass}`, style: { padding: "2px 8px" } }, task.priority),
                          overdue && h("span", { className: "status-pill status-danger", style: { padding: "2px 8px" } }, "Overdue"),
                          h("span", null, `${task.category}${task.vehicle_name ? ` · ${task.vehicle_name}` : ""}`),
                          task.due_date && h("span", null, `Due ${task.due_date}`),
                          task.target_km && h("span", null, `@ ${Number(task.target_km).toLocaleString("en-IN")} km`),
                          Number(task.estimated_cost) > 0 && h("span", null, API.formatINR(task.estimated_cost))
                        )
                      )
                    ),
                    h("button", { type: "button", className: "btn-danger", onClick: () => deleteTask(task.id) }, "Delete")
                  );
                })
          )
        ),

        // Right: Active Reminders Panel
        h("aside", { className: "panel sticky-card" },
          h("h2", null, "⏰ Reminders"),
          h("form", { onSubmit: addReminder, style: { marginBottom: "18px" } },
            h("div", { className: "form-group" },
              h("label", null, "Reminder Title"),
              h("input", { type: "text", value: remTitle, onChange: e => setRemTitle(e.target.value), placeholder: "e.g. Insurance Renewal", required: true })
            ),
            h("div", { className: "form-group" },
              h("label", null, "Due Date"),
              h("input", { type: "date", value: remDate, onChange: e => setRemDate(e.target.value), required: true })
            ),
            h("div", { className: "form-group" },
              h("label", null, "Type"),
              h("select", { value: remType, onChange: e => setRemType(e.target.value) },
                ["Service", "Insurance", "Document", "PUC", "Tyres"].map(t => h("option", { key: t }, t))
              )
            ),
            h("button", { type: "submit", className: "outline-btn btn-sm", style: { width: "100%" } }, "+ Schedule Reminder")
          ),
          reminders.length === 0
            ? h("p", { style: { color: "var(--muted)", fontSize: "13px" } }, "No reminders scheduled.")
            : reminders.map(r =>
                h("div", { key: r.id, style: { padding: "12px", background: "var(--bg-elevated)", border: "1px solid var(--border)", borderRadius: "12px", marginBottom: "10px" } },
                  h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" } },
                    h("div", null,
                      h("strong", { style: { fontSize: "14px", textDecoration: r.status === "Done" ? "line-through" : "none" } }, r.title),
                      h("div", { style: { fontSize: "12px", color: "var(--muted)", marginTop: "3px" } }, `${r.reminder_type} · Due ${r.due_date}`)
                    ),
                    h("span", { className: "status-pill " + (r.status === "Done" ? "status-ok" : "status-warn"), style: { padding: "2px 8px" } }, r.status)
                  ),
                  h("div", { style: { display: "flex", gap: "8px", marginTop: "8px" } },
                    h("button", { type: "button", className: "outline-btn btn-sm", style: { padding: "4px 10px", fontSize: "12px" }, onClick: () => toggleReminderStatus(r) }, r.status === "Done" ? "Reopen" : "Mark Done"),
                    h("button", { type: "button", className: "btn-danger", style: { padding: "4px 10px", fontSize: "12px" }, onClick: () => deleteReminder(r.id) }, "Delete")
                  )
                )
              )
        )
      )
    );
  }

  const rootEl = document.getElementById("react-checklist-root");
  if (rootEl) {
    window.ReactDOM.createRoot(rootEl).render(h(ChecklistApp));
  }
})();
