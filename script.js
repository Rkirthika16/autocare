// Global page bootstrapper for AutoCare home & static pages
document.addEventListener("DOMContentLoaded", () => {
  // Wire quick API status badge on home page if present
  const statusEl = document.getElementById("apiStatusBadge");
  if (statusEl && window.AutoCareAPI) {
    if (window.AutoCareAPI.isFileProtocol()) {
      statusEl.textContent = "Static Mode (run node server.js for full stack)";
      statusEl.className = "status-pill status-warn";
    } else {
      window.AutoCareAPI.get("/api/health")
        .then(() => {
          statusEl.textContent = "● Backend API & SQLite Online";
          statusEl.className = "status-pill status-ok";
        })
        .catch(() => {
          statusEl.textContent = "● Backend Offline";
          statusEl.className = "status-pill status-warn";
        });
    }
  }
});
