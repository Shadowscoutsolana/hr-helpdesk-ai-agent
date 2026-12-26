// HR/IT Helpdesk page: sign in, chat, streaming answers, voice recording, spoken answers and theme.
// Talks to app.py: /api/login, /api/logout, /api/me, /api/ask, /api/voice, /api/speak/{id}, /api/examples.
// HR staff go to the control panel (/hr, web/hr.js) after signing in, and can come back here to chat.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const chat = $("chat"), messages = $("messages"), input = $("input"), form = $("composer");
  const sendBtn = $("send"), micBtn = $("mic");

  let busy = false;          // one question at a time
  let controller = null;     // lets "New chat" cancel a running request

  // ───────────────────────── Theme ─────────────────────────
  function toggleTheme() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
  }
  $("theme-toggle").addEventListener("click", toggleTheme);
  $("theme-toggle-top").addEventListener("click", toggleTheme);

  // ───────────────────────── Sidebar (small screens) ─────────────────────────
  const sidebar = $("sidebar"), scrim = $("scrim");
  const openSidebar = (open) => { sidebar.classList.toggle("open", open); scrim.classList.toggle("open", open); };
  $("open-sidebar").addEventListener("click", () => openSidebar(true));
  $("close-sidebar").addEventListener("click", () => openSidebar(false));
  scrim.addEventListener("click", () => openSidebar(false));

  // ───────────────────────── Sign in / sign out ─────────────────────────
  // The session is an HttpOnly cookie set by the server: this script can't read it (so injected
  // script can't steal it). The page asks /api/me who is signed in.
  const loginForm = $("login-form"), loginError = $("login-error"), loginBtn = $("login-btn");
  $("theme-toggle-login").addEventListener("click", toggleTheme);

  async function checkSession() {
    const r = await fetch("/api/me").catch(() => null);
    if (r?.ok) signedIn(await r.json());
    else signedOut();
  }

  function signedOut(message = "") {
    document.body.dataset.auth = "out";
    loginError.textContent = message;
    $("login-password").value = "";
    $("login-id").focus();
  }

  function signedIn(user) {
    document.body.dataset.auth = "in";   // show the chat first, so the text box can measure itself
    resetChat();
    const first = user.name.split(" ")[0];
    $("user-name").textContent = user.name;
    $("user-role").textContent = `${user.emp_id} · ${user.role === "hr" ? "HR" : "Employee"}`;
    $("user-avatar").textContent = user.name.split(" ").map((w) => w[0]).join("").slice(0, 2);
    $("role-chip").hidden = user.role !== "hr";
    $("panel-link").hidden = user.role !== "hr";
    $("welcome-title").textContent = `How can I help you today, ${first}?`;
    $("welcome-sub").textContent = user.role === "hr"
      ? "You have HR access: look up any employee (E101 to E115), check policies, or raise and check tickets for anyone."
      : "Ask about your leave, devices, VPN or passwords, check a policy, or raise or check a ticket.";
    loadExamples();
    input.focus();
  }

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginError.textContent = "";
    loginBtn.disabled = true;
    loginBtn.textContent = "Signing in…";
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emp_id: $("login-id").value.trim(), password: $("login-password").value }),
      });
      const body = await r.json().catch(() => ({}));
      if (r.ok && body.role === "hr") location.href = "/hr";  // HR starts in the control panel
      else if (r.ok) signedIn(body);
      else loginError.textContent = typeof body.detail === "string" ? body.detail : "Couldn't sign in.";
    } catch {
      loginError.textContent = "Can't reach the server. Is the app running?";
    } finally {
      loginBtn.disabled = false;
      loginBtn.textContent = "Sign in";
    }
  });
  document.querySelectorAll(".demo-user").forEach((b) => b.addEventListener("click", () => {
    $("login-id").value = b.dataset.id;
    $("login-password").focus();
  }));

  $("logout").addEventListener("click", async () => {
    resetChat();
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    signedOut();
  });

  // ───────────────────────── Examples (they depend on your role) ─────────────────────────
  async function loadExamples() {
    const r = await fetch("/api/examples").catch(() => null);
    if (!r?.ok) return;
    const { cards, groups } = await r.json();
    const nav = $("examples"), cardBox = $("cards");
    nav.replaceChildren();
    cardBox.replaceChildren();
    for (const g of groups) {
      const h = document.createElement("h3");
      h.textContent = g.group;
      nav.append(h);
      for (const q of g.questions) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = q;
        b.title = q;
        b.addEventListener("click", () => { openSidebar(false); askTyped(q); });
        nav.append(b);
      }
    }
    for (const c of cards) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "card";
      const title = document.createElement("strong"), sub = document.createElement("span");
      title.textContent = c.title;
      sub.textContent = c.subtitle;
      b.append(title, sub);
      b.addEventListener("click", () => askTyped(c.q));
      cardBox.append(b);
    }
  }

  function resetChat() {
    controller?.abort();
    recorder.cancel();
    player.stop();
    messages.replaceChildren();
    chat.classList.remove("has-messages");
    setBusy(false);
    input.value = "";
    autosize();
  }

  $("new-chat").addEventListener("click", () => {
    resetChat();
    openSidebar(false);
    input.focus();
  });

  // ───────────────────────── Composer ─────────────────────────
  function autosize() {
    input.style.height = "auto";
    if (input.scrollHeight) input.style.height = `${Math.min(input.scrollHeight, 200)}px`;  // 0 while hidden
    sendBtn.disabled = busy || !input.value.trim();
  }
  input.addEventListener("input", autosize);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q || busy) return;
    input.value = "";
    autosize();
    askTyped(q);
  });

  function setBusy(on) {
    busy = on;
    if (form.dataset.mode !== "recording") form.dataset.mode = on ? "busy" : "idle";
    sendBtn.disabled = on || !input.value.trim();
  }

  function toast(text) {
    document.querySelector(".toast")?.remove();
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = text;
    document.body.append(t);
    setTimeout(() => t.remove(), 3500);
  }

  // ───────────────────────── Messages ─────────────────────────
  function nearBottom() { return chat.scrollHeight - chat.scrollTop - chat.clientHeight < 120; }
  function scrollDown(force) { if (force || nearBottom()) chat.scrollTop = chat.scrollHeight; }

  const MIC_TAG = '<span class="voice-tag"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>voice</span>';

  function addUser(text, { voice = false, pending = false } = {}) {
    chat.classList.add("has-messages");
    const node = $("tpl-user").content.firstElementChild.cloneNode(true);
    setUserText(node, text, voice);
    node.classList.toggle("pending", pending);
    messages.append(node);
    scrollDown(true);
    return node;
  }
  function setUserText(node, text, voice) {
    const bubble = node.querySelector(".bubble");
    bubble.innerHTML = voice ? MIC_TAG : "";
    bubble.append(document.createTextNode(text));   // text, never HTML
    node.classList.remove("pending");
  }

  function addBot() {
    const node = $("tpl-bot").content.firstElementChild.cloneNode(true);
    node.querySelector(".content").innerHTML =
      '<div class="thinking"><span class="dots"><i></i><i></i><i></i></span><span>Thinking…</span></div>';
    messages.append(node);
    scrollDown(true);
    return node;
  }

  function showError(node, text) {
    const content = node.querySelector(".content");
    content.classList.add("error");
    content.textContent = `⚠️ ${text}`;
  }

  // ───────────────────────── Asking ─────────────────────────
  // The server answers with one JSON object per line (NDJSON): "question" at once, then "answer".
  async function stream(url, options, handlers) {
    controller = new AbortController();
    let response;
    try {
      response = await fetch(url, { ...options, signal: controller.signal });
    } catch (err) {
      if (err.name !== "AbortError") handlers.error("Can't reach the server. Is the app running?");
      return;
    }
    if (response.status === 401) {   // session expired or signed out in another tab
      resetChat();
      signedOut("Your session has ended. Please sign in again.");
      return;
    }
    if (!response.ok) {
      let message = `The server returned an error (${response.status}).`;
      try { const body = await response.json(); if (typeof body.detail === "string") message = body.detail; } catch { /* not JSON */ }
      handlers.error(message);
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          handlers[ev.type]?.(ev);
        }
      }
    } catch (err) {
      if (err.name !== "AbortError") handlers.error("The connection was interrupted. Please try again.");
    }
  }

  async function askTyped(question) {
    if (busy || !question.trim()) return;
    setBusy(true);
    let bot = null;
    await stream("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    }, {
      question: (ev) => { addUser(ev.text); bot = addBot(); },
      answer: (ev) => renderAnswer(bot, ev, false),
      error: (msg) => showError(bot || addBot(), typeof msg === "string" ? msg : msg.message),
    });
    setBusy(false);
  }

  async function askVoice(wav) {
    if (busy) return;
    setBusy(true);
    const user = addUser("Transcribing…", { voice: true, pending: true });
    let bot = null;
    const body = new FormData();
    body.append("audio", wav, "question.wav");
    await stream("/api/voice", { method: "POST", body }, {
      question: (ev) => { setUserText(user, ev.text, true); bot = addBot(); },
      answer: (ev) => renderAnswer(bot, ev, true),
      error: (msg) => {
        const text = typeof msg === "string" ? msg : msg.message;
        if (bot) showError(bot, text);
        else { user.remove(); if (!messages.children.length) chat.classList.remove("has-messages"); toast(text); }
      },
    });
    setBusy(false);
  }

  // ───────────────────────── Rendering an answer ─────────────────────────
  const GUARD = {
    ok: { label: "Allowed", cls: "ok" },
    injection: { label: "Blocked: prompt injection", cls: "blocked" },
    off_topic: { label: "Refused: not an HR/IT question", cls: "refused" },
    too_long: { label: "Refused: message too long", cls: "refused" },
  };
  const ICON = {
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z"/></svg>',
    tool: '<svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/></svg>',
    doc: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    speaker: '<svg class="icon-speaker" viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    pause: '<svg class="icon-pause" viewBox="0 0 24 24"><path d="M9 5v14M15 5v14"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>',
  };

  function renderAnswer(node, ev, spoken) {
    const g = GUARD[ev.guard.reason] || { label: ev.guard.reason, cls: "refused" };
    const content = node.querySelector(".content");
    content.innerHTML = "";
    if (g.cls !== "ok") {
      const n = document.createElement("div");
      n.className = `notice ${g.cls}`;
      n.innerHTML = ICON.shield;
      n.append(g.label);
      content.append(n);
    }
    const body = document.createElement("div");
    body.innerHTML = markdown(ev.answer);
    const seen = new Set();   // show each citation once per answer, even if the AI repeats it
    body.querySelectorAll(".cite").forEach((c) => { if (seen.has(c.textContent)) c.remove(); else seen.add(c.textContent); });
    content.append(...body.childNodes);

    // Actions: read aloud, copy
    const meta = node.querySelector(".meta");
    const speakBtn = button("action", ICON.speaker + ICON.pause, "Read aloud");
    speakBtn.addEventListener("click", () => player.toggle(ev.id, speakBtn));
    const copyBtn = button("action", ICON.copy, "Copy");
    copyBtn.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(ev.answer); } catch { return toast("Couldn't copy"); }
      copyBtn.innerHTML = ICON.check;
      setTimeout(() => { copyBtn.innerHTML = ICON.copy; }, 1500);
    });
    meta.append(speakBtn, copyBtn, Object.assign(document.createElement("span"), { className: "sep" }));

    // Chips: each one opens the details panel
    const details = node.querySelector(".details");
    details.innerHTML = detailsHtml(ev, g);
    const chips = [];
    const chip = (html, cls = "") => { const c = button(`chip ${cls}`, html); c.setAttribute("aria-expanded", "false"); chips.push(c); meta.append(c); };
    chip(`${ICON.shield}${esc(g.label)}`, g.cls);
    if (ev.guard.pii.length) chip(`${ICON.lock}PII hidden`);
    if (ev.tools.length) chip(`${ICON.tool}${ev.tools.length} tool${ev.tools.length > 1 ? "s" : ""}`);
    if (ev.sources.length) chip(`${ICON.doc}${ev.sources.length} source${ev.sources.length > 1 ? "s" : ""}`);
    chip(`${ICON.clock}${Number(ev.seconds).toFixed(1)} s`);
    for (const c of chips) {
      c.addEventListener("click", () => {
        details.hidden = !details.hidden;
        chips.forEach((x) => x.setAttribute("aria-expanded", String(!details.hidden)));
        if (!details.hidden) scrollDown();
      });
    }
    scrollDown();
    if (spoken) player.play(ev.id, speakBtn);   // asked by voice: answer by voice
  }

  function button(cls, html, label) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.innerHTML = html;
    if (label) { b.title = label; b.setAttribute("aria-label", label); }
    return b;
  }

  function detailsHtml(ev, g) {
    const rows = [];
    const row = (k, v) => rows.push(`<dt>${k}</dt><dd>${v}</dd>`);
    row("Guardrail", `${esc(g.label)} · decided by <code>${esc(ev.guard.layer)}</code>`);
    if (ev.guard.pii.length) row("PII removed", `${esc(ev.guard.pii.join(", "))} (before the AI saw the question)`);
    if (ev.tools.length) row("Tools", `<ul>${ev.tools.map((t) => `<li><code>${esc(t.name)}(${esc(JSON.stringify(t.args))})</code></li>`).join("")}</ul>`);
    if (ev.sources.length) row("Sources", `<ul>${ev.sources.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>`);
    if (ev.unknown_citations.length) row("⚠️ Unverified", esc(ev.unknown_citations.join(", ")));
    if (ev.pii_in_answer.length) row("PII hidden in answer", esc(ev.pii_in_answer.join(", ")));
    row("Time", `${Number(ev.seconds).toFixed(1)} s`);
    return `<dl>${rows.join("")}</dl>`;
  }

  // ───────────────────────── Tiny, safe Markdown ─────────────────────────
  // Everything is HTML-escaped first, so text from the AI can never become a tag or a script.
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function inline(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s.,;:!?)]|$)/g, "$1<em>$2</em>")
      .replace(/\[([^[\]]+?) &gt; ([^[\]]+?)\]/g, '<span class="cite">$1 › $2</span>');   // [Policy > Section]
  }
  function markdown(text) {
    const out = [];
    let list = null, para = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join("<br>")}</p>`); para = []; } };
    const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.tag}>`); list = null; } };
    for (const raw of text.split("\n")) {
      const line = raw.trimEnd();
      const bullet = line.match(/^\s*[-*•]\s+(.*)$/), numbered = line.match(/^\s*\d+[.)]\s+(.*)$/), heading = line.match(/^#{1,6}\s+(.*)$/);
      if (bullet || numbered) {
        flushPara();
        const tag = bullet ? "ul" : "ol";
        if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
        list.items.push((bullet || numbered)[1]);
      } else if (heading) {
        flushPara(); flushList();
        out.push(`<h4>${inline(heading[1])}</h4>`);
      } else if (!line.trim()) {
        flushPara(); flushList();
      } else {
        flushList();
        para.push(line.trim());
      }
    }
    flushPara(); flushList();
    return out.join("");
  }

  // ───────────────────────── Spoken answers ─────────────────────────
  const player = (() => {
    const audio = new Audio();
    let currentId = null, currentBtn = null;
    const reset = () => { currentBtn?.classList.remove("playing", "loading"); currentId = currentBtn = null; };
    audio.addEventListener("playing", () => { currentBtn?.classList.remove("loading"); currentBtn?.classList.add("playing"); });
    audio.addEventListener("ended", reset);
    audio.addEventListener("error", () => { if (currentId) toast("Couldn't play the spoken answer"); reset(); });
    function play(id, btn) {
      stop();
      currentId = id; currentBtn = btn;
      btn.classList.add("loading");
      audio.src = `/api/speak/${id}`;
      audio.play().catch(() => reset());   // the browser may block autoplay; the 🔊 button still works
    }
    function stop() { audio.pause(); reset(); }
    function toggle(id, btn) { if (currentId === id) stop(); else play(id, btn); }
    return { play, stop, toggle };
  })();

  // ───────────────────────── Voice recorder ─────────────────────────
  //   press and HOLD (>= 0.35 s): records while held, sends on release (walkie-talkie)
  //   short TAP:                  keeps recording; tap ✓ (the same button) to send, ✕ to cancel
  const recorder = (() => {
    const HOLD_MS = 350, MIN_SECONDS = 0.5, MAX_SECONDS = 60, RATE = 16000, BARS = 48;
    let state = "idle";   // idle | starting | holding | toggled
    let pressing = false, ignoreRelease = false, pressedAt = 0, releasedAt = 0, startedAt = 0;
    let stream, ctx, source, node, chunks = [], level = 0, timer = null, released = false;
    const wave = $("rec-wave"), time = $("rec-time"), hint = $("rec-hint");

    async function start() {
      state = "starting";
      released = false;
      pressedAt = performance.now();
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
        ctx = new AudioContext();
        await ctx.audioWorklet.addModule("/static/recorder-worklet.js");
      } catch (err) {
        cleanup();
        state = "idle";
        toast(err.name === "NotAllowedError" || err.name === "NotFoundError"
          ? "Microphone blocked or not found: allow it from the icon left of the address bar"
          : "Couldn't start the microphone");
        return;
      }
      if (state !== "starting") { cleanup(); return; }   // cancelled while starting
      source = ctx.createMediaStreamSource(stream);
      node = new AudioWorkletNode(ctx, "capture");
      chunks = [];
      node.port.onmessage = (e) => {
        chunks.push(e.data);
        let sum = 0;
        for (const s of e.data) sum += s * s;
        level = Math.max(level * 0.85, Math.sqrt(sum / e.data.length));   // smoothed loudness
      };
      source.connect(node);
      startedAt = performance.now();
      wave.replaceChildren();
      time.textContent = "0:00";
      form.dataset.mode = "recording";
      state = "holding";
      form.dataset.hold = "true";
      hint.textContent = "Release to send";
      timer = setInterval(tick, 100);
      if (released) afterRelease();   // the button was let go while the mic was starting
    }

    function tick() {
      const s = (performance.now() - startedAt) / 1000;
      time.textContent = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
      const bar = document.createElement("i");
      bar.style.height = `${Math.max(3, Math.min(28, level * 160))}px`;
      wave.append(bar);
      while (wave.children.length > BARS) wave.firstElementChild.remove();
      if (s >= MAX_SECONDS) finish(true);
    }

    function afterRelease() {
      if (releasedAt - pressedAt >= HOLD_MS) return finish(true);   // it was a hold: send now
      state = "toggled";                                              // it was a tap: keep recording
      form.dataset.hold = "false";
      hint.textContent = "Tap ✓ to send";
    }

    function cleanup() {
      clearInterval(timer);
      node?.disconnect(); source?.disconnect();
      stream?.getTracks().forEach((t) => t.stop());   // turns the browser's red "recording" dot off
      ctx?.close().catch(() => {});
      node = source = stream = ctx = null;
    }

    function finish(send) {
      if (state === "starting") { state = "idle"; return; }   // start() cleans up when it notices
      if (state !== "holding" && state !== "toggled") return;
      const rate = ctx.sampleRate;
      cleanup();
      state = "idle";
      form.dataset.mode = busy ? "busy" : "idle";
      const seconds = chunks.reduce((n, c) => n + c.length, 0) / rate;
      if (!send) return;
      if (seconds < MIN_SECONDS) return toast("Too short. Hold the mic while you speak, or tap to start");
      askVoice(toWav(chunks, rate));
    }

    function toWav(parts, inputRate) {
      // Join the pieces, resample to 16 kHz by averaging, 16-bit PCM, WAV header. About 32 KB per second.
      const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
      let offset = 0;
      for (const p of parts) { all.set(p, offset); offset += p.length; }
      const ratio = inputRate / RATE, pcm = new Int16Array(Math.floor(all.length / ratio));
      for (let i = 0; i < pcm.length; i++) {
        const from = Math.floor(i * ratio), to = Math.min(all.length, Math.floor((i + 1) * ratio));
        let sum = 0;
        for (let j = from; j < to; j++) sum += all[j];
        const s = Math.max(-1, Math.min(1, sum / Math.max(1, to - from)));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      const buf = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(buf);
      const text = (at, s) => [...s].forEach((ch, i) => v.setUint8(at + i, ch.charCodeAt(0)));
      text(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); text(8, "WAVE");
      text(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      text(36, "data"); v.setUint32(40, pcm.length * 2, true);
      new Int16Array(buf, 44).set(pcm);
      return new Blob([buf], { type: "audio/wav" });
    }

    function press() {
      if (state === "toggled") { ignoreRelease = true; return finish(true); }   // second tap: send
      if (state !== "idle" || busy) return;
      player.stop();
      pressing = true;
      start();
    }
    function release() {
      if (ignoreRelease) { ignoreRelease = false; return; }
      if (!pressing) return;
      pressing = false;
      releasedAt = performance.now();
      if (state === "starting") released = true;
      else if (state === "holding") afterRelease();
    }

    micBtn.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); press(); } });
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", release);
    micBtn.addEventListener("contextmenu", (e) => e.preventDefault());   // long-press on phones
    micBtn.addEventListener("keydown", (e) => {
      if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); press(); }
    });
    micBtn.addEventListener("keyup", (e) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); release(); }
    });
    $("rec-cancel").addEventListener("click", () => cancel());
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") cancel(); });

    function cancel() {
      pressing = false;
      finish(false);
    }
    return { cancel };
  })();

  checkSession();
})();
