"""Servidor privado da equipe: site estático + decisões de revisão compartilhadas.

Só biblioteca padrão. Ambiente: REVIEW_USERS_JSON, REVIEW_DB_PATH, PORT. Ver DEPLOY.md.
"""
import base64
import contextlib
import hmac
import json
import mimetypes
import os
import shutil
import sqlite3
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

SITE = Path(__file__).resolve().parent / "HTML" / "latam-artists"
EXTENSIONS = {".html", ".js", ".json", ".css", ".svg", ".png", ".jpg", ".jpeg",
              ".gif", ".webp", ".avif", ".ico", ".woff", ".woff2", ".ttf", ".otf"}
PRIVATE_DIRS = {"scripts"}
DECISIONS = {"aceito", "rejeitado", "verificar"}
MAX_BODY = 32 * 1024
MAX_NOTE = 4000
HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=31536000",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow",
    # 'unsafe-inline': as páginas existentes usam script e estilo inline; jsdelivr é o d3 das versões antigas.
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
        "style-src 'self' 'unsafe-inline' https://use.typekit.net https://p.typekit.net; "
        "font-src 'self' data: https://use.typekit.net; img-src 'self' data: blob:; "
        "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; "
        "frame-ancestors 'none'"
    ),
}


def load_users(raw):
    """Valida REVIEW_USERS_JSON sem nunca ecoar o conteúdo."""
    try:
        users = json.loads(raw or "")
    except ValueError:
        users = None
    if not isinstance(users, dict) or not users or not all(
            name and ":" not in name and isinstance(pw, str) and pw for name, pw in users.items()):
        raise SystemExit("REVIEW_USERS_JSON deve ser um objeto JSON {usuário: senha} não vazio")
    return {name: pw.encode() for name, pw in users.items()}


@contextlib.contextmanager
def database(path):
    with contextlib.closing(sqlite3.connect(path, timeout=10)) as con:
        with con:  # commit ou rollback
            yield con


class Handler(BaseHTTPRequestHandler):
    server_version = "review"
    sys_version = ""
    timeout = 30

    def end_headers(self):
        for name, value in HEADERS.items():
            self.send_header(name, value)
        super().end_headers()

    def reply(self, status, body, content_type="text/plain; charset=utf-8", extra=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in extra:
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def reply_json(self, status, data):
        self.reply(status, json.dumps(data, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def error(self, status, message):
        self.reply_json(status, {"error": message})

    def authenticate(self):
        """Devolve o usuário autenticado ou responde 401 e devolve None."""
        scheme, _, token = self.headers.get("Authorization", "").partition(" ")
        if scheme.lower() == "basic":
            try:
                name, sep, password = base64.b64decode(token.strip(), validate=True).decode().partition(":")
            except ValueError:
                sep = ""
            if sep:
                expected = self.server.users.get(name)
                if hmac.compare_digest(password.encode(), expected or b"\0") and expected:
                    return name
        self.reply(401, b"Authentication required\n",
                   extra=[("WWW-Authenticate", 'Basic realm="Review", charset="UTF-8"')])
        return None

    def same_origin(self):
        origin = urlsplit(self.headers.get("Origin", ""))
        return (origin.scheme in ("http", "https")
                and origin.netloc.lower() == self.headers.get("Host", "").lower()
                and self.headers.get("Sec-Fetch-Site", "same-origin") == "same-origin")

    def decisions(self, reviewer):
        with database(self.server.db_path) as con:
            rows = con.execute("SELECT artist_id, reviewer, decisao, nota, updated_at FROM decisions "
                               "ORDER BY artist_id, reviewer").fetchall()
        keys = ("artist_id", "reviewer", "decisao", "nota", "updated_at")
        self.reply_json(200, {"reviewer": reviewer, "decisions": [dict(zip(keys, row)) for row in rows]})

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/healthz":  # única rota sem senha: o healthcheck do Railway não autentica
            try:
                with database(self.server.db_path) as con:
                    con.execute("SELECT 1 FROM decisions LIMIT 1")
            except sqlite3.Error:
                return self.reply(503, b"unavailable\n")
            return self.reply(200, b"ok\n")
        user = self.authenticate()
        if not user:
            return
        if path == "/api/decisions":
            return self.decisions(user)
        self.static(path)

    do_HEAD = do_GET

    def static(self, path):
        parts = [p for p in unquote(path).split("/") if p]
        if not parts:
            parts = ["index.html"]
        # startswith(".") cobre "..", "." e arquivos ocultos.
        if any(p.startswith(".") or "\\" in p or "\0" in p for p in parts) or parts[0].lower() in PRIVATE_DIRS:
            return self.error(404, "not found")
        try:
            file = SITE.joinpath(*parts).resolve(strict=True)
            if (not file.is_relative_to(SITE) or not file.is_file()
                    or file.suffix.lower() not in EXTENSIONS):
                return self.error(404, "not found")
            handle = file.open("rb")
        except (OSError, ValueError):
            return self.error(404, "not found")
        with handle:
            kind = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
            if kind.startswith("text/") or kind == "application/json":
                kind += "; charset=utf-8"
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(os.fstat(handle.fileno()).st_size))
            cache = "private, max-age=3600" if kind.startswith(("image/", "font/")) else "no-store"
            self.send_header("Cache-Control", cache)
            self.end_headers()
            if self.command != "HEAD":
                shutil.copyfileobj(handle, self.wfile)

    def mutate(self):
        user = self.authenticate()
        if not user:
            return
        path = self.path.split("?", 1)[0]
        prefix = "/api/decisions/"
        if self.command not in ("PUT", "DELETE") or not path.startswith(prefix):
            return self.error(405, "method not allowed")
        if not self.same_origin():
            return self.error(403, "cross-origin request rejected")
        artist_id = path[len(prefix):]
        if artist_id not in self.server.roster:
            return self.error(404, "unknown artist")
        if self.command == "DELETE":
            with database(self.server.db_path) as con:
                con.execute("DELETE FROM decisions WHERE artist_id = ? AND reviewer = ?", (artist_id, user))
            return self.decisions(user)

        if self.headers.get_content_type() != "application/json":
            return self.error(415, "Content-Type must be application/json")
        length = self.headers.get("Content-Length", "")
        if not (length.isascii() and length.isdigit()):
            return self.error(411, "Content-Length required")
        if int(length) > MAX_BODY:
            return self.error(413, "body too large")
        try:
            data = json.loads(self.rfile.read(int(length)).decode())
        except (ValueError, RecursionError):
            return self.error(400, "invalid JSON")
        if not isinstance(data, dict) or set(data) != {"decisao", "nota"}:
            return self.error(400, "body must have exactly decisao and nota")
        decisao, nota = data["decisao"], data["nota"]
        if not isinstance(decisao, str) or decisao not in DECISIONS:
            return self.error(400, "decisao must be aceito, rejeitado or verificar")
        if not isinstance(nota, str) or len(nota) > MAX_NOTE or "\0" in nota:
            return self.error(400, f"nota must be a string of at most {MAX_NOTE} characters")
        try:
            nota.encode()
        except UnicodeEncodeError:  # surrogate solto
            return self.error(400, "nota is not valid text")
        now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        with database(self.server.db_path) as con:
            con.execute("INSERT OR REPLACE INTO decisions (artist_id, reviewer, decisao, nota, updated_at) "
                        "VALUES (?, ?, ?, ?, ?)", (artist_id, user, decisao, nota, now))
        self.decisions(user)

    do_PUT = do_DELETE = do_POST = do_PATCH = do_OPTIONS = mutate


def create_server(users_json, db_path, port, host="0.0.0.0"):
    users = load_users(users_json)
    if not db_path:
        raise SystemExit("REVIEW_DB_PATH é obrigatório")
    roster = json.loads((SITE / "data" / "revisao.json").read_text(encoding="utf-8"))
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    with database(db_path) as con:
        con.execute("CREATE TABLE IF NOT EXISTS decisions (artist_id TEXT NOT NULL, reviewer TEXT NOT NULL, "
                    "decisao TEXT NOT NULL, nota TEXT NOT NULL, updated_at TEXT NOT NULL, "
                    "PRIMARY KEY (artist_id, reviewer))")
    server = ThreadingHTTPServer((host, port), Handler)
    server.users, server.db_path = users, db_path
    server.roster = frozenset(a["id"] for a in roster["artistas"])
    return server


if __name__ == "__main__":
    create_server(os.environ.get("REVIEW_USERS_JSON"), os.environ.get("REVIEW_DB_PATH"),
                  int(os.environ.get("PORT", "8000"))).serve_forever()
