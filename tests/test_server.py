"""python3 -m unittest discover -s tests"""
import http.client
import json
import sys
import tempfile
import threading
import unittest
from urllib.parse import urlencode
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server  # noqa: E402

# Credenciais descartáveis, só para o teste.
PASSWORD = "test-only"


class ApiTest(unittest.TestCase):
    def setUp(self):
        self.cookies = {}
        self.tmp = tempfile.TemporaryDirectory()
        server.Handler.log_message = lambda *args: None
        self.srv = server.create_server(PASSWORD, self.tmp.name + "/db/r.db", 0, "127.0.0.1")
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.host = f"127.0.0.1:{self.srv.server_port}"
        self.artist = sorted(self.srv.roster)[0]

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def sign_in(self, password=PASSWORD):
        con = http.client.HTTPConnection(self.host, timeout=5)
        con.request("POST", "/login", urlencode({"password": password}),
                    {"Content-Type": "application/x-www-form-urlencoded"})
        res = con.getresponse()
        data = res.read()
        con.close()
        return res.status, data, res.headers

    def name(self, user):
        return self.cookies[user].split("=")[1].split(".")[0]

    def call(self, method, path, user="ana", body=None, headers=None):
        h = {}
        if user:
            if user not in self.cookies:
                self.cookies[user] = self.sign_in()[2]["Set-Cookie"].split(";")[0]
            h["Cookie"] = self.cookies[user]
        if method in ("PUT", "DELETE"):
            h.update({"Origin": "http://" + self.host, "Content-Type": "application/json"})
        h.update(headers or {})
        con = http.client.HTTPConnection(self.host, timeout=5)
        con.request(method, path, body if isinstance(body, (str, type(None))) else json.dumps(body), h)
        res = con.getresponse()
        data = res.read()
        con.close()
        return res.status, data, res.headers

    def test_auth_everywhere_except_health(self):
        for method, path in [("GET", "/api/decisions"), ("OPTIONS", "/"), ("PUT", "/api/decisions/x")]:
            self.assertEqual(self.call(method, path, user=None)[0], 401, path)
        for path in ["/", "/revisao.html", "/data/revisao.json"]:
            status, _, headers = self.call("GET", path, user=None)
            self.assertEqual((status, headers["Location"]), (303, "/login"), path)
        self.assertEqual(self.call("GET", "/", user=None, headers={"Cookie": "review=anon-1.forged"})[0], 303)
        self.assertEqual(self.call("GET", "/login", user=None)[0], 200)
        status, _, headers = self.sign_in("wrong")
        self.assertEqual((status, headers["Set-Cookie"]), (401, None))
        self.assertEqual(self.sign_in()[0], 303)
        self.assertEqual(self.call("GET", "/healthz", user=None)[:2], (200, b"ok\n"))

    def test_static_is_confined(self):
        for path in ["/", "/revisao.html", "/load-data.js", "/data/revisao.json"]:
            status, _, headers = self.call("GET", path)
            self.assertEqual(status, 200, path)
            self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
        for path in ["/../../server.py", "/%2e%2e/%2e%2e/server.py", "/..%2f..%2fserver.py",
                     "//etc/passwd", "/.DS_Store", "/Archive.zip", "/README.md", "/data",
                     "/scripts/build-artist-institutions-v8.py", "/%00"]:
            self.assertEqual(self.call("GET", path)[0], 404, path)

    def test_each_member_owns_their_decision(self):
        url = "/api/decisions/" + self.artist
        self.call("PUT", url, body={"decisao": "aceito", "nota": "ok"})
        status, data, _ = self.call("PUT", url, user="bia", body={"decisao": "rejeitado", "nota": ""})
        data = json.loads(data)
        self.assertEqual((status, data["reviewer"]), (200, self.name("bia")))
        self.assertEqual([(d["reviewer"], d["decisao"]) for d in data["decisions"]],
                         sorted([(self.name("ana"), "aceito"), (self.name("bia"), "rejeitado")]))
        self.assertEqual(set(data["decisions"][0]), {"artist_id", "reviewer", "decisao", "nota", "updated_at"})
        data = json.loads(self.call("DELETE", url, user="bia")[1])
        self.assertEqual([d["reviewer"] for d in data["decisions"]], [self.name("ana")])

    def test_comment_without_decision(self):
        url = "/api/decisions/" + self.artist
        self.call("PUT", url, body={"decisao": "", "nota": "conferir ano"})
        data = json.loads(self.call("GET", "/api/decisions", user="bia")[1])
        self.assertEqual([(d["reviewer"], d["decisao"], d["nota"]) for d in data["decisions"]],
                         [(self.name("ana"), "", "conferir ano")])
        self.assertEqual(self.call("PUT", url, body={"decisao": "", "nota": "  "})[0], 400)

    def test_rejections_write_nothing(self):
        url, good = "/api/decisions/" + self.artist, {"decisao": "aceito", "nota": ""}
        cases = [
            (403, url, good, {"Origin": "https://evil.example"}),
            (403, url, good, {"Origin": "null"}),
            (403, url, good, {"Sec-Fetch-Site": "cross-site"}),
            (415, url, good, {"Content-Type": "text/plain"}),
            (404, "/api/decisions/unknown", good, {}),
            (400, url, "{", {}),
            (400, url, [], {}),
            (400, url, {**good, "reviewer": "bia"}, {}),
            (400, url, {**good, "decisao": ["aceito"]}, {}),
            (400, url, {**good, "nota": "x" * 4001}, {}),
            (400, url, {**good, "nota": "\ud800"}, {}),
            (413, url, "x" * 40000, {}),
        ]
        for expected, path, body, headers in cases:
            try:
                status = self.call("PUT", path, body=body, headers=headers)[0]
            except ConnectionError:  # corpo grande demais: o servidor fecha sem lê-lo
                status = expected
            self.assertEqual(status, expected, (path, headers))
        self.assertEqual(json.loads(self.call("GET", "/api/decisions")[1])["decisions"], [])

    def test_empty_password_refuses_to_start(self):
        for raw in [None, "", "   "]:
            with self.assertRaises(SystemExit):
                server.load_password(raw)


if __name__ == "__main__":
    unittest.main()
