// Shared AutoCare API Integration Client (Experiment 12)
(function (global) {
  const TOKEN_KEY = "autocare_token";
  const LOCAL_API_FALLBACK = "";

  function isFileProtocol() {
    return global.location && global.location.protocol === "file:";
  }

  function getToken() {
    try {
      return global.localStorage.getItem(TOKEN_KEY) || "";
    } catch {
      return "";
    }
  }

  function setToken(token) {
    try {
      if (token) global.localStorage.setItem(TOKEN_KEY, token);
      else global.localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  function formatINR(value) {
    const num = Number(value || 0);
    return "₹" + num.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  async function request(path, options = {}) {
    if (isFileProtocol()) {
      const err = new Error("Backend API requires running `node server.js` and opening http://localhost:3000.");
      err.code = "OFFLINE_FILE_MODE";
      throw err;
    }

    const headers = Object.assign({ Accept: "application/json" }, options.headers || {});
    const token = getToken();
    if (token && !headers.Authorization) {
      headers.Authorization = `Bearer ${token}`;
    }

    const fetchOpts = {
      method: options.method || "GET",
      credentials: "same-origin",
      headers,
    };

    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      fetchOpts.body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
    }

    const response = await fetch(LOCAL_API_FALLBACK + path, fetchOpts);
    const contentType = response.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const message = (data && typeof data === "object" && data.error) || `Request failed (${response.status})`;
      const err = new Error(message);
      err.status = response.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function showToast(message, type = "info") {
    let container = document.getElementById("ac-toast-container");
    if (!container) {
      container = document.createElement("div");
      container.id = "ac-toast-container";
      container.className = "toast-container";
      document.body.appendChild(container);
    }
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("show"));
    setTimeout(() => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 260);
    }, 3400);
  }

  function notifyCartUpdated(cart) {
    global.dispatchEvent(new CustomEvent("autocare:cart-updated", { detail: cart }));
  }

  function notifyAuthUpdated(user) {
    global.dispatchEvent(new CustomEvent("autocare:auth-updated", { detail: user }));
  }

  global.AutoCareAPI = {
    isFileProtocol,
    getToken,
    setToken,
    formatINR,
    escapeHtml,
    request,
    showToast,
    notifyCartUpdated,
    notifyAuthUpdated,
    get: (p) => request(p, { method: "GET" }),
    post: (p, body) => request(p, { method: "POST", body }),
    patch: (p, body) => request(p, { method: "PATCH", body }),
    put: (p, body) => request(p, { method: "PUT", body }),
    del: (p) => request(p, { method: "DELETE" }),
  };
})(window);
