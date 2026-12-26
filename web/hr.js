// HR control panel: tickets (filter, assign, change status, add a note) and employees (profile, leave, tickets).
// Talks to app.py: /api/me, /api/logout and the HR-only /api/hr/* routes. All text is set with
// textContent, never innerHTML, so data from the database can never become HTML or script.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);

  const STATUS = { open: "Open", in_progress: "In progress", resolved: "Resolved", closed: "Closed" };
  const ACTIVE = ["open", "in_progress"];

  let tickets = [];
  let employees = [];
  let me = null;

  // ───────────────────────── Small helpers ─────────────────────────
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    node.append(...children.flat().filter((c) => c != null && c !== false));  // a child may be a list (two lines)
    return node;
  }

  // Postgres gives "2026-12-17 10:14:05.84+00"; browsers want "2026-12-17T10:14:05.84+00:00".
  function parseTime(text) {
    if (!text) return null;
    const d = new Date(text.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));
    return isNaN(d) ? null : d;
  }
  function formatTime(text, withTime = true) {
    const d = parseTime(text);
    if (!d) return "";
    return d.toLocaleString("en-IN", withTime
      ? { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "short", year: "numeric" });
  }
  const formatDate = (text) => text ? formatTime(text + "T00:00:00", false) : "";

  const statusBadge = (s) => el("span", { class: "status" }, el("i", { class: `dot ${s}`, "aria-hidden": "true" }), STATUS[s] || s);

  function toast(text) {
    document.querySelector(".toast")?.remove();
    const t = el("div", { class: "toast", role: "status", text });
    document.body.append(t);
    setTimeout(() => t.remove(), 2600);
  }

  async function api(path, options = {}) {
    const r = await fetch(path, options).catch(() => null);
    if (!r) throw new Error("Can't reach the server. Is the app running?");
    if (r.status === 401) { location.href = "/"; throw new Error("Please sign in."); }
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(typeof body.detail === "string" ? body.detail : `Request failed (${r.status}).`);
    return body;
  }

  // ───────────────────────── Theme and sidebar ─────────────────────────
  function toggleTheme() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
  }
  $("theme-toggle").addEventListener("click", toggleTheme);
  $("theme-toggle-top").addEventListener("click", toggleTheme);

  const sidebar = $("sidebar"), scrim = $("scrim");
  const openSidebar = (open) => { sidebar.classList.toggle("open", open); scrim.classList.toggle("open", open); };
  $("open-sidebar").addEventListener("click", () => openSidebar(true));
  $("close-sidebar").addEventListener("click", () => openSidebar(false));
  scrim.addEventListener("click", () => openSidebar(false));

  // ───────────────────────── Views ─────────────────────────
  function showView(name) {
    for (const b of document.querySelectorAll(".nav-item[data-view]")) {
      if (b.dataset.view === name) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    $("view-tickets").hidden = name !== "tickets";
    $("view-employees").hidden = name !== "employees";
    history.replaceState(null, "", name === "tickets" ? "/hr" : `/hr#${name}`);
    openSidebar(false);
  }
  for (const b of document.querySelectorAll(".nav-item[data-view]")) {
    b.addEventListener("click", () => showView(b.dataset.view));
  }

  // ───────────────────────── Tickets ─────────────────────────
  const search = $("ticket-search"), statusFilter = $("ticket-status"), categoryFilter = $("ticket-category");
  const assigneeFilter = $("ticket-assignee");
  const hrStaff = () => employees.filter((e) => e.department === "HR");  // only HR staff can be given a ticket

  function renderStats() {
    const box = $("stats");
    box.replaceChildren();
    for (const [key, label] of Object.entries(STATUS)) {
      const count = tickets.filter((t) => t.status === key).length;
      box.append(el("button", {
        type: "button", class: "stat", "aria-pressed": String(statusFilter.value === key),
        onclick: () => { statusFilter.value = statusFilter.value === key ? "" : key; renderTickets(); },
      },
        el("span", { class: "stat-label" }, el("i", { class: `dot ${key}`, "aria-hidden": "true" }), label),
        el("span", { class: "stat-value", text: count.toLocaleString("en-IN") }),
      ));
    }
    const active = tickets.filter((t) => ACTIVE.includes(t.status)).length;
    $("nav-open").textContent = active ? String(active) : "";
  }

  function matchesTicket(t) {
    const s = statusFilter.value, c = categoryFilter.value;
    if (s === "active" ? !ACTIVE.includes(t.status) : s && t.status !== s) return false;
    if (c && t.category !== c) return false;
    const a = assigneeFilter.value;
    if (a === "me" && t.assigned_to !== me.emp_id) return false;
    if (a === "none" && t.assigned_to) return false;
    const q = search.value.trim().toLowerCase().replace(/^#/, "");
    if (!q) return true;
    return [String(t.ticket_id), t.emp_id, t.name, t.department, t.description, t.note || "", t.assigned_to_name || ""]
      .some((v) => v.toLowerCase().includes(q));
  }

  function renderTickets() {
    renderStats();
    const rows = $("ticket-rows");
    rows.replaceChildren();
    const shown = tickets.filter(matchesTicket);
    for (const t of shown) {
      const open = () => openTicket(t.ticket_id);
      rows.append(el("tr", {
        tabindex: "0", "aria-label": `Ticket ${t.ticket_id}, ${t.name}, ${STATUS[t.status] || t.status}`,
        onclick: open, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } },
      },
        el("td", { class: "id", text: `#${t.ticket_id}` }),
        el("td", { class: "who" }, t.name, el("small", { text: `${t.emp_id} · ${t.department}` })),
        el("td", {}, el("span", { class: "tag", text: t.category })),
        el("td", { class: "desc" }, el("span", { class: "clamp", text: t.description })),
        el("td", { class: "when", text: formatTime(t.created_at) }),
        el("td", {}, statusBadge(t.status)),
        el("td", { class: "who" }, t.assigned_to
          ? (t.assigned_to === me.emp_id ? "You" : t.assigned_to_name)
          : el("span", { class: "unassigned", text: "Unassigned" })),
        el("td", { class: "when" }, t.updated_at
          ? [formatTime(t.updated_at), el("small", { text: `by ${t.updated_by_name || t.updated_by}` })]
          : "—"),
      ));
    }
    const empty = $("tickets-empty");
    empty.hidden = shown.length > 0;
    empty.textContent = tickets.length ? "No tickets match these filters." : "No tickets yet.";
  }
  search.addEventListener("input", renderTickets);
  statusFilter.addEventListener("change", renderTickets);
  categoryFilter.addEventListener("change", renderTickets);
  assigneeFilter.addEventListener("change", renderTickets);

  async function loadTickets() {
    const data = await api("/api/hr/tickets");
    tickets = data.tickets;
    renderTickets();
  }

  // Change a ticket
  const dialog = $("ticket-dialog"), ticketForm = $("ticket-form");
  let editing = null;

  function openTicket(id) {
    const t = tickets.find((x) => x.ticket_id === id);
    if (!t) return;
    editing = t;
    $("ticket-dialog-title").textContent = `Ticket #${t.ticket_id}`;
    const facts = $("ticket-facts");
    facts.replaceChildren(
      el("dt", { text: "Employee" }), el("dd", { text: `${t.name} (${t.emp_id}), ${t.department}` }),
      el("dt", { text: "Category" }), el("dd", { text: t.category }),
      el("dt", { text: "Raised" }), el("dd", { text: formatTime(t.created_at) }),
      el("dt", { text: "Status" }), el("dd", {}, statusBadge(t.status)),
    );
    $("ticket-description").textContent = t.description;
    $("ticket-new-status").value = t.status;
    const assigned = $("ticket-assigned");
    assigned.replaceChildren(el("option", { value: "", text: "Unassigned" }),
      ...hrStaff().map((s) => el("option", { value: s.emp_id, text: s.emp_id === me.emp_id ? `${s.name} (you)` : s.name })));
    assigned.value = t.assigned_to || "";
    $("ticket-note").value = t.note || "";
    $("ticket-updated").textContent = t.updated_at
      ? `Last changed ${formatTime(t.updated_at)} by ${t.updated_by_name || t.updated_by}.` : "Not changed by HR yet.";
    $("ticket-error").textContent = "";
    dialog.showModal();
    $("ticket-new-status").focus();
  }

  ticketForm.addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "save" || !editing) return;  // Cancel / Close: let the dialog close
    e.preventDefault();
    const save = $("ticket-save");
    save.disabled = true;
    $("ticket-error").textContent = "";
    try {
      const updated = await api(`/api/hr/tickets/${editing.ticket_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: $("ticket-new-status").value,
          note: $("ticket-note").value.trim(),
          assigned_to: $("ticket-assigned").value,
        }),
      });
      const person = employees.find((e) => e.emp_id === updated.assigned_to);
      Object.assign(editing, updated, { updated_by: me.emp_id, updated_by_name: me.name, assigned_to_name: person?.name || null });
      dialog.close();
      renderTickets();
      renderEmployees();
      const who = !updated.assigned_to ? "unassigned"
        : `assigned to ${updated.assigned_to === me.emp_id ? "you" : person?.name || updated.assigned_to}`;
      toast(`Ticket #${updated.ticket_id} saved: ${STATUS[updated.status].toLowerCase()}, ${who}.`);
    } catch (err) {
      $("ticket-error").textContent = err.message;
    } finally {
      save.disabled = false;
    }
  });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });  // click outside closes
  $("assign-me").addEventListener("click", () => { $("ticket-assigned").value = me.emp_id; });

  // ───────────────────────── Employees ─────────────────────────
  const employeeSearch = $("employee-search");

  function renderEmployees() {
    const rows = $("employee-rows");
    rows.replaceChildren();
    const q = employeeSearch.value.trim().toLowerCase();
    const shown = employees.filter((e) => !q ||
      [e.emp_id, e.name, e.department, e.designation, e.manager_name || ""].some((v) => v.toLowerCase().includes(q)));
    for (const e of shown) {
      const active = tickets.filter((t) => t.emp_id === e.emp_id && ACTIVE.includes(t.status)).length;
      const open = () => openEmployee(e.emp_id);
      rows.append(el("tr", {
        tabindex: "0", "aria-label": `${e.name}, ${e.emp_id}`,
        onclick: open, onkeydown: (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); } },
      },
        el("td", { class: "id", text: e.emp_id }),
        el("td", { class: "who", text: e.name }),
        el("td", { text: e.department }),
        el("td", { text: e.designation }),
        el("td", { class: "who", text: e.manager_name ? `${e.manager_name} (${e.manager_id})` : "—" }),
        el("td", { class: "when", text: formatDate(e.join_date) }),
        el("td", { class: "num", text: String(active) }),
      ));
    }
    const empty = $("employees-empty");
    empty.hidden = shown.length > 0;
    empty.textContent = "No employees match this search.";
  }
  employeeSearch.addEventListener("input", renderEmployees);

  async function loadEmployees() {
    employees = (await api("/api/hr/employees")).employees;
    renderEmployees();
  }

  const employeeDialog = $("employee-dialog"), employeeBody = $("employee-body");
  $("employee-close").addEventListener("click", () => employeeDialog.close());
  employeeDialog.addEventListener("click", (e) => { if (e.target === employeeDialog) employeeDialog.close(); });

  async function openEmployee(empId) {
    $("employee-dialog-title").textContent = empId;
    employeeBody.replaceChildren(el("p", { class: "loading", text: "Loading…" }));
    employeeDialog.showModal();
    let e;
    try {
      e = await api(`/api/hr/employees/${encodeURIComponent(empId)}`);
    } catch (err) {
      employeeBody.replaceChildren(el("p", { class: "login-error", text: err.message }));
      return;
    }
    $("employee-dialog-title").textContent = `${e.name} (${e.emp_id})`;

    const leave = el("div", { class: "leave-grid" }, ...e.balances.map((b) => {
      const meter = el("i");
      meter.style.width = `${b.total ? Math.round((b.remaining / b.total) * 100) : 0}%`;  // CSSOM: allowed by the CSP
      return el("div", { class: "leave" },
        el("div", { class: "leave-label", text: `${b.leave_type} leave` }),
        el("div", { class: "leave-value" }, String(b.remaining), el("small", { text: ` of ${b.total} days left` })),
        el("div", { class: "meter", role: "img", "aria-label": `${b.remaining} of ${b.total} days left` }, meter),
      );
    }));

    const assets = e.assets.length
      ? el("ul", { class: "list" }, ...e.assets.map((a) => el("li", {},
          el("strong", { text: a.model }), " ",
          el("span", { class: "muted", text: `${a.asset_type} · ${a.serial_no} · since ${formatDate(a.assigned_on)}` }))))
      : el("p", { class: "muted", text: "No assets assigned." });

    const theirTickets = e.tickets.length
      ? el("ul", { class: "list" }, ...e.tickets.map((t) => el("li", {},
          el("button", { type: "button", onclick: () => { employeeDialog.close(); openTicket(t.ticket_id); } },
            el("span", { class: "ticket-line" }, el("span", { class: "muted", text: `#${t.ticket_id} ${t.category} · ` }), t.description),
            statusBadge(t.status)))))
      : el("p", { class: "muted", text: "No tickets raised." });

    employeeBody.replaceChildren(
      el("dl", { class: "facts" },
        el("dt", { text: "Department" }), el("dd", { text: e.department }),
        el("dt", { text: "Designation" }), el("dd", { text: e.designation }),
        el("dt", { text: "Manager" }), el("dd", { text: e.manager_name ? `${e.manager_name} (${e.manager_id})` : "—" }),
        el("dt", { text: "Joined" }), el("dd", { text: formatDate(e.join_date) }),
      ),
      el("h3", { class: "section-title", text: "Leave balance" }), leave,
      el("h3", { class: "section-title", text: "Assets" }), assets,
      el("h3", { class: "section-title", text: `Tickets (latest ${e.tickets.length})` }), theirTickets,
    );
  }

  // ───────────────────────── Start ─────────────────────────
  async function loadAll() {
    try {
      await Promise.all([loadTickets(), loadEmployees()]);
    } catch (err) {
      toast(err.message);
    }
  }
  $("refresh").addEventListener("click", async () => { await loadAll(); toast("Up to date."); });

  $("logout").addEventListener("click", async () => {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    location.href = "/";
  });

  (async () => {
    const r = await fetch("/api/me").catch(() => null);
    if (!r?.ok) { location.href = "/"; return; }   // sign in on the chat page first
    me = await r.json();
    if (me.role !== "hr") { document.body.dataset.auth = "denied"; return; }
    document.body.dataset.auth = "hr";
    $("user-name").textContent = me.name;
    $("user-role").textContent = `${me.emp_id} · HR`;
    $("user-avatar").textContent = me.name.split(" ").map((w) => w[0]).join("").slice(0, 2);
    showView(location.hash === "#employees" ? "employees" : "tickets");
    await loadAll();
  })();
})();
