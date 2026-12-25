// Unified Navigation Bar + Live Auth & Cart Badge
(function () {
  const NAV_ITEMS = [
    { href: "index.html", label: "Home" },
    { href: "catalogue.html", label: "Catalogue" },
    { href: "calculator.html", label: "Expenses" },
    { href: "budget.html", label: "Budget" },
    { href: "dashboard.html", label: "React Dashboard" },
    { href: "checklist.html", label: "To-Do List" },
    { href: "community.html", label: "Community" },
    { href: "experiments.html", label: "All 15 Expts" },
  ];

  function currentPage() {
    const seg = (window.location.pathname || "").split("/").pop();
    return seg || "index.html";
  }

  function createLink(href, label, className) {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = label;
    if (className) a.className = className;
    if (currentPage() === href) a.classList.add("active");
    return a;
  }

  async function renderNavbar() {
    const nav = document.querySelector("nav.navbar");
    if (!nav) return;

    nav.innerHTML = "";
    nav.classList.add("ac-navbar");

    const logo = document.createElement("a");
    logo.href = "index.html";
    logo.className = "logo";
    logo.append("AUTO");
    const span = document.createElement("span");
    span.textContent = "CARE";
    logo.appendChild(span);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "nav-toggle";
    toggle.setAttribute("aria-label", "Toggle navigation menu");
    toggle.textContent = "☰";

    const links = document.createElement("div");
    links.className = "nav-links";

    for (const item of NAV_ITEMS) {
      links.appendChild(createLink(item.href, item.label));
    }

    const cartLink = createLink("cart.html", "Cart ", "nav-cart-link");
    const badge = document.createElement("span");
    badge.className = "nav-badge";
    badge.id = "navCartBadge";
    badge.textContent = "0";
    cartLink.appendChild(badge);
    links.appendChild(cartLink);

    const authSlot = document.createElement("div");
    authSlot.className = "nav-auth-slot";
    authSlot.appendChild(createLink("login.html", "Login"));
    authSlot.appendChild(createLink("register.html", "Get Started", "btn btn-sm"));
    links.appendChild(authSlot);

    toggle.addEventListener("click", () => {
      links.classList.toggle("open");
    });

    nav.appendChild(logo);
    nav.appendChild(toggle);
    nav.appendChild(links);

    if (window.AutoCareAPI && window.AutoCareAPI.isFileProtocol()) {
      const banner = document.createElement("div");
      banner.className = "offline-banner";
      banner.textContent = "Static file mode detected. Run `node server.js` and visit http://localhost:3000 for Auth, SQLite API, Cart, OTP & Community features.";
      nav.insertAdjacentElement("afterend", banner);
      return;
    }

    await refreshState(authSlot, badge);

    window.addEventListener("autocare:cart-updated", (e) => {
      const count = e.detail && typeof e.detail.count === "number" ? e.detail.count : 0;
      badge.textContent = String(count);
    });

    window.addEventListener("autocare:auth-updated", () => {
      refreshState(authSlot, badge);
    });
  }

  async function refreshState(authSlot, badge) {
    if (!window.AutoCareAPI) return;
    try {
      const me = await window.AutoCareAPI.get("/api/auth/me");
      authSlot.innerHTML = "";
      if (me && me.authenticated && me.user) {
        const prof = createLink("profile.html", me.user.full_name.split(" ")[0]);
        prof.classList.add("nav-user-pill");
        authSlot.appendChild(prof);

        if (!me.user.is_verified) {
          authSlot.appendChild(createLink("otp.html", "Verify OTP", "nav-verify-pill"));
        }

        const logoutBtn = document.createElement("button");
        logoutBtn.type = "button";
        logoutBtn.className = "outline-btn btn-sm nav-logout-btn";
        logoutBtn.textContent = "Logout";
        logoutBtn.addEventListener("click", async () => {
          try {
            await window.AutoCareAPI.post("/api/auth/logout", {});
            window.AutoCareAPI.setToken("");
            window.AutoCareAPI.showToast("Signed out successfully.", "info");
            window.AutoCareAPI.notifyAuthUpdated(null);
            if (currentPage() === "profile.html") window.location.reload();
          } catch (err) {
            window.AutoCareAPI.showToast(err.message, "error");
          }
        });
        authSlot.appendChild(logoutBtn);
      } else {
        authSlot.appendChild(createLink("login.html", "Login"));
        authSlot.appendChild(createLink("register.html", "Get Started", "btn btn-sm"));
      }
    } catch {
      // Backend unreachable; leave login links
    }

    try {
      const cart = await window.AutoCareAPI.get("/api/cart");
      badge.textContent = String(cart.count || 0);
    } catch {
      badge.textContent = "0";
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", renderNavbar);
  } else {
    renderNavbar();
  }
})();
