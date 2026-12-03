#!/usr/bin/env python3
"""Local server for feedback-mode review pages (desktop). Serves the rendered page with comment UI injected,
keeps the comment threads in memory, and lets Claude block until the reviewer hits Send or Approve.

usage: review_server.py --page FILE --port N [--repo DIR]        (start it through serve.sh; binds 127.0.0.1 only)

GET  /          the page + feedback.css/js          GET /state  {threads, sent, approved, rev}
GET  /wait      blocks until Send or Approve, then {approved, threads: [open threads], onApprove?: instruction for Claude}
                ?timeout=<s> returns {"waiting": true} after s seconds with nothing to report (the wake is kept)
POST /comment {path,line,code,text}  (no path/line = general comment)   /edit {id,index,text}   /reply {id,text,by: user|claude}   /resolve {id,resolved}
POST /delete {id,index} (own messages; the thread goes with its last one)   /reviewed {path,hash|null}
POST /config {scope: repo|global, onApprove}   writes <repo>/.diff-review.json or the global file (empty removes it)
POST /send (needs an open thread)     /approve {onApprove?} (refused while any thread is open; onApprove is a one-time override)

Thread status: open (waiting for Claude) -> addressed (Claude replied) -> resolved (reviewer clicked Resolve).
"""
import argparse
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ap = argparse.ArgumentParser()
ap.add_argument("--page", required=True)
ap.add_argument("--port", type=int, required=True)
ap.add_argument("--repo", help="reads `onApprove` (an instruction for Claude) from <repo>/.diff-review.json when the reviewer approves")
args = ap.parse_args()
here = os.path.dirname(os.path.abspath(__file__))
cond = threading.Condition()
# Global config shared by every repo; the env var lets tests avoid the real home directory.
GLOBAL = os.environ.get("DIFF_REVIEW_GLOBAL_CONFIG") or os.path.expanduser("~/.diff-review.json")
S = {"threads": [], "sent": False, "approved": False, "wake": False, "override": None, "next": 0, "reviewed": {}}


def now():
    return int(time.time() * 1000)


def open_threads():
    return [t for t in S["threads"] if t["status"] == "open"]


def cfg_path(scope):
    return GLOBAL if scope == "global" else os.path.join(args.repo, ".diff-review.json") if args.repo else None


def read_approve(scope):
    """The `onApprove` instruction in one config file, or None. Re-read each time so edits apply without a restart."""
    try:
        v = json.load(open(cfg_path(scope))).get("onApprove")
    except (OSError, ValueError, TypeError, AttributeError):
        return None
    return v.strip() if isinstance(v, str) and v.strip() else None


def on_approve():
    """(instruction, source): one-time override, else this repo's, else the global one."""
    for src, v in (("once", S["override"]), ("repo", read_approve("repo")), ("global", read_approve("global"))):
        if v:
            return v, src
    return None, None


def state():
    return {"threads": S["threads"], "sent": S["sent"], "approved": S["approved"], "rev": os.path.getmtime(args.page),
            "onApprove": on_approve()[0], "source": on_approve()[1], "repoApprove": read_approve("repo"), "globalApprove": read_approve("global"),
            "hasRepo": bool(args.repo), "reviewed": S["reviewed"]}


def thread(tid):
    return next((t for t in S["threads"] if t["id"] == tid), None)


# Variable-weight UI font for the comment UI; falls back to the system font offline.
FONT = "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&display=swap"


def page():
    html = open(args.page).read()
    css = open(os.path.join(here, "feedback.css")).read()
    js = open(os.path.join(here, "feedback.js")).read()
    inject = f'<link rel="stylesheet" href="{FONT}"><style>{css}</style><script>{js}</script>'
    return html.replace("</body>", inject + "</body>", 1) if "</body>" in html else html + inject


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def reply(self, code, body, ctype="application/json"):
        data = (body if isinstance(body, str) else json.dumps(body)).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def host_ok(self):
        # Blocks DNS rebinding: a web page on another origin can't reach this server under a name of its own.
        return self.headers.get("Host", "") in (f"127.0.0.1:{args.port}", f"localhost:{args.port}")

    def do_GET(self):
        if not self.host_ok():
            return self.reply(403, {"error": "bad host"})
        p = self.path.split("?")[0]
        if p == "/":
            return self.reply(200, page(), "text/html")
        if p == "/state":
            with cond:
                return self.reply(200, state())
        if p == "/wait":
            q = self.path.partition("?")[2]
            limit = next((float(v) for k, _, v in (kv.partition("=") for kv in q.split("&")) if k == "timeout"), None)
            with cond:
                if not cond.wait_for(lambda: S["wake"], timeout=limit):
                    return self.reply(200, {"waiting": True})
                payload = {"approved": S["approved"], "threads": open_threads()}
                if S["approved"]:
                    payload["onApprove"], payload["source"] = on_approve()
            try:
                self.reply(200, payload)
            except OSError:
                return  # the waiter died (killed task, closed shell): leave the wake for the next one
            with cond:
                S["wake"] = S["approved"]  # delivered; stays awake once approved
            return
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        if not self.host_ok() or "application/json" not in self.headers.get("Content-Type", ""):
            return self.reply(403, {"error": "forbidden"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        except ValueError:
            return self.reply(400, {"error": "bad json"})
        text = str(body.get("text", "")).strip()
        with cond:
            code, out = self.mutate(self.path, body, text)
            cond.notify_all()
        self.reply(code, out)

    def mutate(self, p, body, text):
        if p == "/comment":
            general = body.get("path") is None and body.get("line") is None  # a comment on the change as a whole
            if not text or not general and (not isinstance(body.get("path"), str) or not isinstance(body.get("line"), int)):
                return 400, {"error": "need text, and path + line unless it is a general comment"}
            S["next"] += 1  # a counter, not len(): deleted threads must not free their ids
            t = {"id": f"t{S['next']}", "path": body.get("path"), "line": body.get("line"),
                 "code": str(body.get("code", "")), "status": "open", "messages": [{"by": "user", "text": text, "at": now()}]}
            S["threads"].append(t)
            return 200, t
        if p == "/edit":
            t = thread(body.get("id"))
            i = body.get("index")
            if not t or not isinstance(i, int) or not 0 <= i < len(t["messages"]) or t["messages"][i]["by"] != "user" or not text:
                return 400, {"error": "can only edit your own messages, with text"}
            t["messages"][i]["text"] = text
            if t["status"] == "addressed":  # Claude answered the old wording
                t["status"] = "open"
            return 200, t
        if p == "/delete":
            t = thread(body.get("id"))
            i = body.get("index")
            if not t or not isinstance(i, int) or not 0 <= i < len(t["messages"]) or t["messages"][i]["by"] != "user":
                return 400, {"error": "can only delete your own messages"}
            del t["messages"][i]
            if not any(m["by"] == "user" for m in t["messages"]):
                S["threads"].remove(t)  # no comment left: the thread goes too
            elif t["status"] != "resolved":
                t["status"] = "addressed" if t["messages"][-1]["by"] == "claude" else "open"
            if not open_threads():
                S["sent"] = False  # nothing left for Claude to answer
            return 200, {"ok": True}
        if p == "/reviewed":
            # hash identifies the file's content; the page treats a mismatch as "changed since reviewed"
            if not isinstance(body.get("path"), str):
                return 400, {"error": "need path"}
            if isinstance(body.get("hash"), str):
                S["reviewed"][body["path"]] = body["hash"]
            else:
                S["reviewed"].pop(body["path"], None)
            return 200, {"ok": True}
        if p in ("/reply", "/resolve"):
            t = thread(body.get("id"))
            if not t:
                return 404, {"error": "no such thread"}
            if p == "/resolve":
                last = t["messages"][-1]["by"]
                t["status"] = "resolved" if body.get("resolved") else ("addressed" if last == "claude" else "open")
                return 200, t
            by = body.get("by")
            if by not in ("user", "claude") or not text:
                return 400, {"error": "need text and by=user|claude"}
            t["messages"].append({"by": by, "text": text, "at": now()})
            if by == "user":
                t["status"] = "open"
            else:
                S["sent"] = False
                if t["status"] != "resolved":
                    t["status"] = "addressed"
            return 200, t
        if p == "/config":
            scope = body.get("scope")
            path = cfg_path(scope) if scope in ("repo", "global") else None
            if not path or not isinstance(body.get("onApprove"), str):
                return 400, {"error": "need scope (repo needs --repo) and onApprove (string)"}
            text = body["onApprove"].strip()
            try:
                cfg = json.load(open(path)) if os.path.exists(path) else {}
                assert isinstance(cfg, dict)
            except (ValueError, AssertionError):
                return 400, {"error": f"{path} is not a JSON object; fix it by hand first"}  # never clobber it
            if not text and "onApprove" not in cfg:
                return 200, {"onApprove": None}  # nothing to remove; don't create a file
            if text:
                cfg["onApprove"] = text
            else:
                cfg.pop("onApprove", None)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path + ".tmp", "w") as fh:
                json.dump(cfg, fh, indent=2)
                fh.write("\n")
            os.replace(path + ".tmp", path)
            return 200, {"onApprove": text or None}
        if p == "/send":
            if not open_threads():
                return 400, {"error": "no open threads"}
            S["sent"], S["wake"] = True, True
            return 200, {"ok": True}
        if p == "/approve":
            if open_threads():
                return 400, {"error": "open threads remain"}
            once = body.get("onApprove")
            S["override"] = once.strip() if isinstance(once, str) and once.strip() else None
            S["approved"], S["wake"] = True, True
            return 200, {"ok": True}
        return 404, {"error": "not found"}


srv = ThreadingHTTPServer(("127.0.0.1", args.port), H)
srv.daemon_threads = True
srv.serve_forever()
