"""Checks the plugin's local server: who may ask, which files it gives, and the ignore file. Run it with test.sh."""
import http.client, json, os, shutil, subprocess, tempfile, unittest
from urllib.parse import urlparse, parse_qs

HERE = os.path.dirname(os.path.abspath(__file__))
SCREEN = "androidApp/src/main/kotlin/com/example/notes/notes/NotesScreen.kt"


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp()
        self.project = os.path.join(self.folder, "project")
        shutil.copytree(os.path.join(HERE, "..", "..", "test-project"), self.project)
        with open(os.path.join(self.folder, "secret.kt"), "w") as f:
            f.write("val secret = 1")
        self.server = subprocess.Popen(
            [os.environ["JAVA"], "-cp", os.environ["TEST_CLASSPATH"], "dev.codemap.TestHostKt", self.project],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        url = urlparse(self.server.stdout.readline().split()[1])
        self.address, self.port, self.token = url.hostname, url.port, parse_qs(url.query)["t"][0]

    def tearDown(self):
        self.server.stdin.close()
        self.server.wait(10)
        self.server.stdout.close()
        shutil.rmtree(self.folder)

    def ask(self, path, body, **headers):
        c = http.client.HTTPConnection(self.address, self.port, timeout=20)
        c.request("POST", path, json.dumps(body), headers or {"X-Code-Map": self.token})
        r = c.getresponse()
        text = r.read()
        c.close()
        return r.status, json.loads(text) if text[:1] in (b"{", b"[") else text

    def ignore_file(self):
        with open(os.path.join(self.project, ".codemapignore")) as f:
            return f.read()

    def test_only_this_computer_with_the_token(self):
        self.assertEqual(self.address, "127.0.0.1")
        self.assertEqual(self.ask("/api/files", {}, **{"X-Code-Map": "wrong"})[0], 403)
        self.assertEqual(self.ask("/api/files", {}, **{"X-Other": "none"})[0], 403)
        self.assertEqual(self.ask("/api/files", {}, **{"X-Code-Map": self.token, "Host": "example.com"})[0], 403)

    def test_ignore_file_line_is_added_and_taken_out(self):
        before = self.ignore_file()
        status, answer = self.ask("/api/ignore", {"path": SCREEN, "on": True})
        self.assertEqual((status, answer["file"], answer["rule"], answer["changed"]), (200, ".codemapignore", "/" + SCREEN, True))
        self.assertEqual(self.ignore_file(), before + "/" + SCREEN + "\n")
        self.assertFalse(self.ask("/api/ignore", {"path": SCREEN, "on": True})[1]["changed"])
        self.assertEqual(self.ask("/api/ignore", {"path": "iosApp", "on": True})[1]["rule"], "/iosApp/")
        self.ask("/api/ignore", {"path": "iosApp", "on": False})
        self.ask("/api/ignore", {"path": SCREEN, "on": False})
        self.assertEqual(self.ignore_file(), before)

    def test_nothing_outside_the_project(self):
        before = self.ignore_file()
        for path in ("../secret.kt", "..", ".", "", os.path.join(self.folder, "secret.kt")):
            self.assertEqual(self.ask("/api/ignore", {"path": path, "on": True})[0], 404, path)
        self.assertEqual(self.ignore_file(), before)
        self.assertEqual(self.ask("/api/preview", {"path": "../secret.kt", "function": "x"})[1]["message"], "File not found")

    def test_a_file_opens_in_the_editor(self):
        self.ask("/api/open", {"path": SCREEN, "line": 7, "keep": False})
        self.assertEqual(self.server.stdout.readline().strip(), "OPEN NotesScreen.kt 7 false")


if __name__ == "__main__":
    unittest.main()
