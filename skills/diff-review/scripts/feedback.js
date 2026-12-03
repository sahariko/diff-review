(function () {
  // Feedback mode: injected by review_server.py only, so published and phone pages stay read-only.
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function post(path, body) {
    return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json(); }).then(function (j) { poll(true); return j; });
  }
  var rev = null, last = "", state = { threads: [] };

  var CHECK = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5"/></svg>';
  var SEND = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 8h10M8.5 3.5L13 8l-4.5 4.5"/></svg>';
  var bar = h("div", "fb-bar");
  var chips = h("div", "fb-chips");
  var hint = h("div", "fb-hint");
  var send = h("button", "fb-btn big"), approve = h("button", "fb-btn big");
  send.type = approve.type = "button";
  var acts = h("div", "fb-acts");
  var cfg = btn("On approve…", "ghost", function () { openConfig(); });
  var once = h("button", "fb-btn big fb-caret", "▾");
  once.type = "button"; once.title = "Approve with a one-time instruction"; once.onclick = openOnce;
  var apGroup = h("div", "fb-split");
  apGroup.append(approve, once);
  acts.append(cfg, apGroup, send);
  bar.append(h("div", "fb-sum"), acts);
  bar.firstChild.append(chips, hint);
  document.body.appendChild(bar);
  send.onclick = function () { post("/send"); };
  approve.onclick = function () { post("/approve"); };
  // Click a chip to jump to the next thread with that status, opening its file if needed.
  var jumps = {};
  function jump(status) {
    var all = Array.prototype.filter.call(document.querySelectorAll('.fb-thread[data-status="' + status + '"]'), function (el) {
      var v = el.closest(".view-split, .view-unified");
      return !v || getComputedStyle(v).display !== "none";
    });
    if (!all.length) return;
    var el = all[(jumps[status] = ((jumps[status] || 0) % all.length) + 1) - 1];
    var d = el.closest("details.file");
    if (d) d.open = true;
    requestAnimationFrame(function () {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("fb-flash"); void el.offsetWidth; el.classList.add("fb-flash");
    });
  }
  function chip(n, label, kind, status) {
    var c = h("button", "fb-chip " + kind);
    c.type = "button"; c.disabled = !n; c.title = n ? "Jump to the next " + label + " comment" : "";
    c.onclick = function () { jump(status); };
    c.append(h("i"), h("b", null, String(n)), document.createTextNode(" " + label));
    return c;
  }
  function ago(ms) {
    var m = Math.round((Date.now() - ms) / 60000);
    return !ms || m < 1 ? "just now" : m < 60 ? m + "m ago" : m < 1440 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago";
  }

  // Where a thread sits: the line in each open or closed file view for that path. Split view puts it under the row pair.
  function files(path) {
    return Array.prototype.filter.call(document.querySelectorAll("details.file"), function (d) { return d.getAttribute("data-path") === path; });
  }
  function lineEls(file, line) { return file.querySelectorAll('[data-a$="-L' + line + '"]'); }
  function slotAfter(el) {
    var host = el.closest(".pair") || el;
    var s = host.nextElementSibling;
    if (!s || !s.classList.contains("fb-slot")) { s = h("div", "fb-slot"); host.after(s); }
    return s;
  }
  // The line may have moved after a fix: same text elsewhere in the file, else the thread is outdated.
  function locate(file, t) {
    var same = function (el) { var c = el.querySelector("code"); return c && c.textContent.trim() === t.code.trim(); };
    var els = Array.prototype.slice.call(lineEls(file, t.line));
    if (els.length && els.every(same)) return els;
    var found = Array.prototype.filter.call(file.querySelectorAll("[data-a]"), same);
    var ln = found.length && /-L(\d+)$/.exec(found[0].getAttribute("data-a"))[1];
    return ln ? Array.prototype.slice.call(lineEls(file, ln)) : [];
  }

  // Content signature of a file view; a "reviewed" mark only holds while it matches.
  function sig(file) {
    var s = Array.prototype.map.call(file.querySelectorAll("[data-a] code"), function (c) { return c.textContent; }).join("\n"), x = 5381;
    for (var i = 0; i < s.length; i++) x = ((x * 33) ^ s.charCodeAt(i)) >>> 0;
    return x + ":" + s.length;
  }
  function markReviewed() {
    document.querySelectorAll("details.file[data-path]").forEach(function (d) {
      var sm = d.querySelector("summary"), b = sm.querySelector(".fb-rev");
      if (!b) {
        b = h("input", "fb-rev");
        b.type = "checkbox"; b.title = "Reviewed";
        b.onclick = function (ev) { ev.stopPropagation(); }; // inside <summary>: don't toggle the file
        b.onchange = function () { post("/reviewed", { path: d.getAttribute("data-path"), hash: b.checked ? sig(d) : null }); };
        sm.append(b);
      }
      var done = (state.reviewed || {})[d.getAttribute("data-path")] === sig(d);
      if (done && !d.classList.contains("fb-reviewed")) d.open = false; // fold when it becomes reviewed; reopening by hand sticks
      d.classList.toggle("fb-reviewed", done);
      b.checked = done;
    });
  }

  function btn(label, cls, fn) {
    var b = h("button", "fb-btn " + (cls || ""), label);
    b.type = "button";
    b.onclick = fn;
    return b;
  }
  function submitOnCmdEnter(ta, form) {
    ta.onkeydown = function (ev) { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) form.requestSubmit(); };
  }

  function msgEl(t, m, i) {
    var d = h("div", "fb-m by-" + m.by);
    var top = h("div", "fb-m-top");
    var who = h("div", "fb-who");
    who.append(h("span", "fb-av", m.by === "claude" ? "C" : "Y"), h("b", null, m.by === "claude" ? "Claude" : "You"), h("time", null, ago(m.at)));
    top.append(who);
    var p = h("p", null, m.text);
    if (m.by === "user") top.append(btn("Delete", "ghost small", function () { post("/delete", { id: t.id, index: i }); }), btn("Edit", "ghost small", function () {
      var f = h("form", "fb-edit"), ta = h("textarea"), row = h("div", "fb-row");
      ta.value = m.text; ta.rows = 3;
      var save = h("button", "fb-btn primary", "Save");
      save.type = "submit";
      row.append(btn("Cancel", "ghost", function () { last = ""; poll(true); }), save);
      f.append(ta, row);
      f.onsubmit = function (ev) { ev.preventDefault(); if (!ta.value.trim()) return; var v = ta.value; ta.value = ""; post("/edit", { id: t.id, index: i, text: v }); };
      submitOnCmdEnter(ta, f);
      p.replaceWith(f); ta.focus();
    }));
    d.append(top, p);
    return d;
  }

  var seen = {};
  function threadEl(t) {
    var el = h("div", "fb-thread" + (seen[t.id] ? "" : " fb-new"));
    seen[t.id] = 1;
    el.setAttribute("data-status", t.status);
    var head = h("div", "fb-head");
    head.append(h("span", "fb-st", t.status),
      btn(t.status === "resolved" ? "Reopen" : "Resolve", "small", function () { post("/resolve", { id: t.id, resolved: t.status !== "resolved" }); }));
    el.append(head);
    t.messages.forEach(function (m, i) { el.append(msgEl(t, m, i)); });
    var f = h("form", "fb-reply"), ta = h("textarea"), row = h("div", "fb-row");
    var b = h("button", "fb-btn", "Reply");
    ta.rows = 1; ta.placeholder = "Reply…";
    b.type = "submit";
    row.append(b);
    f.append(ta, row);
    f.onsubmit = function (ev) { ev.preventDefault(); if (!ta.value.trim()) return; var v = ta.value; ta.value = ""; post("/reply", { id: t.id, by: "user", text: v }); };
    submitOnCmdEnter(ta, f);
    el.append(f);
    return el;
  }

  // What Claude does after Approve. Order of precedence: one-time override, this repo (.diff-review.json), global (~/.diff-review.json).
  var pop = null;
  function closePop() { if (pop) { pop.remove(); pop = null; } }
  function field(label, sub, value, placeholder) {
    var w = h("label", "fb-field"), ta = h("textarea");
    ta.rows = 2; ta.value = value || ""; ta.placeholder = placeholder;
    w.append(h("b", null, label), h("span", "fb-pop-sub", sub), ta);
    return { el: w, ta: ta };
  }
  function popover(title, fields, actions, err) {
    closePop();
    pop = h("form", "fb-pop");
    var row = h("div", "fb-row");
    row.append(err, actions[0], actions[1]);
    pop.append(h("h3", null, title));
    fields.forEach(function (f) { pop.append(f.el); });
    pop.append(row);
    document.body.appendChild(pop);
    fields[0].ta.focus();
    return pop;
  }
  function openConfig() {
    if (pop) return closePop();
    var repo = field("This repo", "Saved to .diff-review.json. Wins over the global one.", state.repoApprove, state.hasRepo ? "e.g. Commit, push and open a PR." : "No repo for this review");
    var glob = field("Everywhere", "Saved to ~/.diff-review.json. Used when the repo sets none.", state.globalApprove, "e.g. Ship it");
    repo.ta.disabled = !state.hasRepo;
    var err = h("span", "fb-err"), save = h("button", "fb-btn primary", "Save");
    save.type = "submit";
    popover("When you approve, Claude should…", [repo, glob], [btn("Cancel", "ghost", closePop), save], err).onsubmit = function (ev) {
      ev.preventDefault();
      var jobs = [];
      if (state.hasRepo && repo.ta.value.trim() !== (state.repoApprove || "")) jobs.push(post("/config", { scope: "repo", onApprove: repo.ta.value }));
      if (glob.ta.value.trim() !== (state.globalApprove || "")) jobs.push(post("/config", { scope: "global", onApprove: glob.ta.value }));
      Promise.all(jobs).then(function (rs) {
        var bad = rs.filter(function (r) { return r.error; })[0];
        if (bad) err.textContent = bad.error; else closePop();
      });
    };
  }
  // Approve with a different instruction, this time only. Nothing is saved.
  function openOnce() {
    if (pop) return closePop();
    var f = field("Just this time", "Replaces the saved instruction for this approval only.", state.onApprove, "Leave empty to just end the review");
    var go = h("button", "fb-btn primary", "Approve with this");
    go.type = "submit";
    popover("Approve with a one-time instruction", [f], [btn("Cancel", "ghost", closePop), go], h("span", "fb-err")).onsubmit = function (ev) {
      ev.preventDefault();
      post("/approve", { onApprove: f.ta.value }).then(closePop);
    };
    f.ta.onkeydown = function (ev) { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) pop.requestSubmit(); };
  }

  // Approving is a milestone: a centered card with confetti, once.
  var celebrated = false;
  function celebrate(next, n, replies) {
    celebrated = true;
    var ov = h("div", "fb-celebrate"), card = h("div", "fb-cele-card");
    var badge = h("div", "fb-cele-badge");
    badge.innerHTML = CHECK;
    var stats = n ? n + " comment" + (n > 1 ? "s" : "") + " reviewed, " + replies + " repl" + (replies === 1 ? "y" : "ies") + " from Claude." : "Clean review, nothing to fix.";
    card.append(badge, h("h2", null, "Approved!"), h("p", null, stats), h("p", "fb-cele-sub", "Claude has been told. You can close this tab."),
      next ? h("p", "fb-cele-next", "Claude will now: " + next + (state.source === "once" ? "  (one-time)" : "")) : document.createTextNode(""),
      btn("Back to the diff", "primary big", function () { ov.remove(); }));
    var colors = ["var(--accent)", "var(--fb-amber)", "#6aa9ff", "#ff8fa3", "#c79bff"];
    for (var i = 0; i < 36; i++) {
      var c = h("i", "fb-confetti");
      c.style.cssText = "left:" + Math.random() * 100 + "%;background:" + colors[i % colors.length] + ";animation-delay:" + Math.random() * 0.8 +
        "s;animation-duration:" + (2.2 + Math.random() * 1.6) + "s;transform:rotate(" + Math.random() * 360 + "deg)";
      ov.append(c);
    }
    ov.append(card);
    ov.onclick = function (ev) { if (ev.target === ov) ov.remove(); };
    document.body.appendChild(ov);
  }

  function render() {
    document.querySelectorAll(".fb-slot, .fb-outdated").forEach(function (n) { n.remove(); });
    var open = 0, done = 0, addr = 0;
    var gen = h("div", "fb-slot fb-general"), first = document.querySelector("details.file[data-path]");
    gen.append(h("h3", null, "General comments"));
    state.threads.forEach(function (t) {
      open += t.status === "open"; addr += t.status === "addressed"; done += t.status === "resolved";
      if (t.path == null) return gen.append(threadEl(t));
      files(t.path).forEach(function (file) {
        var els = locate(file, t);
        if (els.length) {
          els.forEach(function (el) { slotAfter(el).append(threadEl(t)); });
        } else {
          var o = h("div", "fb-outdated");
          o.append(h("p", null, "Line " + t.line + " moved or is gone from this diff: " + t.code.trim()), threadEl(t));
          file.querySelector(".code").prepend(o);
        }
      });
    });
    var gf = h("form", "fb-reply"), gta = h("textarea"), grow = h("div", "fb-row"), gb = h("button", "fb-btn", "Comment");
    gta.rows = 2; gta.placeholder = "A comment on the change as a whole…"; gb.type = "submit";
    grow.append(gb); gf.append(gta, grow);
    gf.onsubmit = function (ev) { ev.preventDefault(); if (!gta.value.trim()) return; var v = gta.value; gta.value = ""; post("/comment", { text: v }); };
    submitOnCmdEnter(gta, gf);
    gen.append(gf);
    if (first) first.parentNode.insertBefore(gen, first);
    bar.classList.toggle("approved", !!state.approved);
    cfg.title = state.onApprove ? "On approve (" + state.source + "): " + state.onApprove : "Nothing configured: Approve just ends the review";
    cfg.classList.toggle("set", !!state.onApprove);
    if (state.approved && !celebrated) celebrate(state.onApprove, state.threads.length, state.threads.reduce(function (n, t) { return n + t.messages.filter(function (m) { return m.by === "claude"; }).length; }, 0));
    chips.replaceChildren(chip(open, "open", "open", "open"), chip(addr, "addressed", "addr", "addressed"), chip(done, "resolved", "done", "resolved"));
    hint.textContent = state.approved ? "Approved. Claude has been told; you can close this tab."
      : state.sent ? "Sent. Waiting for Claude…"
      : open ? "Send your comments, or answer them yourself. Approve unlocks when none are open."
      : state.threads.length ? "Nothing open. Approve when you're happy with the replies." : "Click a line number to comment.";
    send.innerHTML = SEND + "<span></span>";
    send.lastChild.textContent = state.sent && open ? "Send again" : open ? "Send " + open + " comment" + (open > 1 ? "s" : "") : "Send";
    approve.innerHTML = CHECK + "<span>Approve</span>";
    // Sent and waiting for Claude: freeze everything that edits threads until a reply lands.
    var busy = !!state.sent && open > 0 && !state.approved;
    send.disabled = !open || state.approved || busy;
    approve.disabled = once.disabled = !!open || state.approved;
    document.body.classList.toggle("fb-busy", busy);
    document.querySelectorAll(".fb-slot, .fb-outdated, .fb-composer").forEach(function (n) {
      n.querySelectorAll("button, textarea").forEach(function (c) { c.disabled = busy; });
    });
    markReviewed();
    favicon(busy ? "#facc15" : addr && !state.approved ? "#22c55e" : null);
    // The one action that is available is the loud one.
    send.className = "fb-btn big" + (open ? " primary" : "");
    approve.className = "fb-btn big" + (!open && !state.approved ? " primary" : "");
    once.className = "fb-btn big fb-caret" + (!open && !state.approved ? " primary" : "");
  }

  // Click a line number to comment on it. One composer at a time.
  var composer = null;
  document.addEventListener("click", function (ev) {
    var num = ev.target.closest(".num");
    var row = num && num.closest("[data-a]");
    var file = row && row.closest("details.file");
    if (document.body.classList.contains("fb-busy") || !row || !file || !file.getAttribute("data-path") || (composer && composer.contains(ev.target))) return;
    var line = +/-L(\d+)$/.exec(row.getAttribute("data-a"))[1];
    if (composer) composer.remove();
    composer = h("form", "fb-composer");
    var ta = h("textarea"), go = h("button", "fb-btn primary", "Comment"), rowb = h("div", "fb-row");
    ta.rows = 3; ta.placeholder = "What should change, or what do you want to know?";
    go.type = "submit";
    rowb.append(btn("Cancel", "ghost", function () { composer.remove(); composer = null; }), go);
    var ch = h("div", "fb-comp-head");
    ch.append(h("b", null, "Comment on line " + line), h("span", null, "⌘↵ to submit"));
    composer.append(ch, ta, rowb);
    composer.onsubmit = function (e2) {
      e2.preventDefault();
      if (!ta.value.trim()) return;
      var code = row.querySelector("code").textContent;
      post("/comment", { path: file.getAttribute("data-path"), line: line, code: code, text: ta.value });
      composer.remove(); composer = null;
    };
    submitOnCmdEnter(ta, composer);
    (row.closest(".pair") || row).after(composer);
    ta.focus();
  });

  // Site icon; a dot marks the state: yellow = sent, waiting for Claude, green = Claude replied.
  var ICON = "<rect width='28' height='28' rx='6' fill='#1f2430'/><path d='M9 8v8M5 12h8' stroke='#4ade80' stroke-width='2.5' stroke-linecap='round'/><path d='M16 18h8' stroke='#f87171' stroke-width='2.5' stroke-linecap='round'/>";
  function favicon(dot) {
    var l = document.querySelector("link[rel=icon]") || document.head.appendChild(h("link"));
    l.rel = "icon";
    l.href = "data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'>" + ICON +
      (dot ? "<circle cx='26' cy='26' r='4.5' fill='" + dot + "' stroke='#fff' stroke-width='1'/>" : "") + "</svg>");
  }

  function poll(force) {
    fetch("/state").then(function (r) { return r.json(); }).then(function (s) {
      if (rev !== null && s.rev !== rev) return location.reload(); // Claude re-rendered the page
      rev = s.rev;
      var j = JSON.stringify(s);
      if (j === last && !force) return;
      // Don't wipe a reply that is being typed.
      var a = document.activeElement;
      if (a && a.tagName === "TEXTAREA" && a.closest(".fb-slot") && a.value) return;
      last = j; state = s; render();
    }).catch(function () {});
  }
  poll();
  setInterval(poll, 2000);
})();
