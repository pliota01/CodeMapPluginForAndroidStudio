package dev.codemap

import com.google.gson.Gson
import com.google.gson.JsonObject
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetAddress
import java.net.InetSocketAddress
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.attribute.BasicFileAttributes
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** The parts of the IDE the server needs, kept apart so the server can be tested on its own. */
interface Host {
    val root: Path
    val name: String
    /** Text the user has typed but not saved yet: path relative to root -> (stamp, text). */
    fun unsaved(): Map<String, Pair<Long, String>>
    /** Shows a file in the editor. Without [keep], the next file opened this way takes its place. */
    fun open(file: Path, line: Int, keep: Boolean)
    fun openInBrowser()
    /** Changes a text file, or makes it, through the IDE, so an open editor and Undo stay in step. */
    fun edit(file: Path, change: (String) -> String)
    fun preview(file: Path, function: String): PreviewResult
    fun build()
    /** Something to show as soon as a map connects, or null. */
    fun greeting(): Map<String, Any?>?
    fun warn(message: String, error: Throwable)
}

/**
 * Serves the map page and the project's files to it.
 * Listens on this computer only, and every request needs a secret made at start-up,
 * so other programs, web pages and people on the network can't read the project through it.
 */
class MapServer(private val host: Host) {
    private val gson = Gson()
    private val token = ByteArray(24).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
    private val threads = AtomicInteger()
    private val pool = Executors.newCachedThreadPool { r -> Thread(r, "Code Map server ${threads.incrementAndGet()}").apply { isDaemon = true } }
    // the same address each time when it is free, so the page remembers its settings
    private val server: HttpServer = InetAddress.getByName("127.0.0.1").let { me -> try { HttpServer.create(InetSocketAddress(me, 47000 + Math.floorMod(host.root.toString().hashCode(), 2000)), 0) } catch (_: java.io.IOException) { HttpServer.create(InetSocketAddress(me, 0), 0) } }
    private val port get() = server.address.port
    private val clients = CopyOnWriteArrayList<LinkedBlockingQueue<String>>()
    @Volatile private var closed = false
    val connected get() = clients.isNotEmpty()
    val url get() = "http://127.0.0.1:$port/?t=$token"

    init {
        server.executor = pool
        server.createContext("/") { x -> try { route(x) } catch (e: java.io.IOException) { /* the page went away */ } catch (e: Throwable) { host.warn("Code Map request failed: ${x.requestURI.path}", e); runCatching { json(x, 500, mapOf("message" to (e.message ?: e.javaClass.simpleName))) } } finally { x.close() } }
        server.start()
    }

    fun stop() { closed = true; clients.forEach { it.offer("") }; server.stop(0); pool.shutdownNow() }

    /** Tells every open map about something: changed, built, current file, or a file to show. */
    fun send(event: String, data: Map<String, Any?> = emptyMap()) { val text = "event: $event\ndata: ${gson.toJson(data)}\n\n"; clients.forEach { it.offer(text) } }

    fun relative(path: Path): String? { val p = path.toAbsolutePath().normalize(); return if (p.startsWith(host.root)) host.root.relativize(p).joinToString("/") else null }

    private fun route(x: HttpExchange) {
        val from = x.requestHeaders.getFirst("Host")
        if (from != "127.0.0.1:$port" && from != "localhost:$port") return reply(x, 403, "text/plain", "Forbidden".toByteArray())
        val query = (x.requestURI.rawQuery ?: "").split('&').filter { '=' in it }.associate { it.substringBefore('=') to java.net.URLDecoder.decode(it.substringAfter('='), Charsets.UTF_8) }
        val given = x.requestHeaders.getFirst("X-Code-Map") ?: query["t"] ?: ""
        if (!MessageDigest.isEqual(given.toByteArray(), token.toByteArray())) return reply(x, 403, "text/plain", "Open the map from Android Studio.".toByteArray())
        when (x.requestURI.path) {
            "/" -> page(x)
            "/api/files" -> json(x, 200, files())
            "/api/read" -> { val wanted = body(x).getAsJsonArray("paths").map { it.asString }; val typed = host.unsaved(); json(x, 200, wanted.mapNotNull { p -> (typed[p]?.second ?: inside(p)?.let(::read))?.let { p to it } }.toMap()) }
            "/api/open" -> { val b = body(x); inside(b.get("path").asString)?.let { host.open(it, b.get("line")?.asInt ?: 0, b.get("keep")?.asBoolean ?: true) }; json(x, 200, mapOf("ok" to true)) }
            "/api/ignore" -> { val b = body(x); ignore(x, b.get("path").asString, b.get("on").asBoolean) }
            "/api/browser" -> { host.openInBrowser(); json(x, 200, mapOf("ok" to true)) }
            "/api/build" -> { host.build(); json(x, 200, mapOf("ok" to true)) }
            "/api/preview" -> { val b = body(x); val f = inside(b.get("path").asString)
                when (val r = if (f == null) PreviewResult.Problem("failed", "File not found") else host.preview(f, b.get("function").asString)) {
                    is PreviewResult.Image -> reply(x, 200, "image/png", r.png)
                    is PreviewResult.Problem -> json(x, 409, mapOf("state" to r.state, "message" to r.message)) } }
            "/api/events" -> events(x)
            else -> reply(x, 404, "text/plain", "Not found".toByteArray())
        }
    }

    private fun page(x: HttpExchange) {
        val html = javaClass.getResourceAsStream("/web/map.html")!!.use { it.readBytes().toString(Charsets.UTF_8) }
        val setup = gson.toJson(mapOf("token" to token, "name" to host.name)).replace("<", "\\u003c")
        reply(x, 200, "text/html; charset=utf-8", html.replaceFirst("<head>", "<head><script>window.IDE=$setup</script>").toByteArray())
    }

    private fun files(): Map<String, Any> {
        val out = LinkedHashMap<String, String>()
        Files.walkFileTree(host.root, object : SimpleFileVisitor<Path>() {
            override fun preVisitDirectory(dir: Path, a: BasicFileAttributes): FileVisitResult {
                val n = dir.fileName?.toString() ?: ""
                return if (dir != host.root && (n.startsWith(".") || n == "build" || n == "node_modules" || n == "Pods" || n == "DerivedData" || n.endsWith(".xcodeproj") || n.endsWith(".xcassets") || n.endsWith(".xcworkspace"))) FileVisitResult.SKIP_SUBTREE else FileVisitResult.CONTINUE
            }
            override fun visitFile(f: Path, a: BasicFileAttributes): FileVisitResult {
                if (a.isRegularFile && a.size() < 1_000_000 && TEXT.containsMatchIn(f.fileName.toString())) out[host.root.relativize(f).joinToString("/")] = "${a.lastModifiedTime().toMillis()}:${a.size()}"
                return FileVisitResult.CONTINUE
            }
            override fun visitFileFailed(f: Path, e: java.io.IOException) = FileVisitResult.CONTINUE
        })
        for ((p, v) in host.unsaved()) if (p in out) out[p] = "typed:${v.first}"
        val ignore = (listOf(".gitignore") + IGNORE.reversed()).mapNotNull { n -> host.root.resolve(n).takeIf(Files::isRegularFile)?.let(::read) }
        return mapOf("files" to out, "ignore" to ignore, "ignoreFile" to ignoreFile().fileName.toString())
    }

    /** The project's own ignore file for the map; a new one gets the map's name. */
    private fun ignoreFile(): Path = IGNORE.map(host.root::resolve).firstOrNull(Files::isRegularFile) ?: host.root.resolve(IGNORE[0])

    /** Adds a file or folder of the project to the ignore file, or takes that line out again. */
    private fun ignore(x: HttpExchange, p: String, on: Boolean) {
        val f = host.root.resolve(p).normalize()
        if (f == host.root || !f.startsWith(host.root) || !Files.exists(f) || !f.toRealPath().startsWith(host.root.toRealPath())) return json(x, 404, mapOf("message" to "That file is no longer in the project."))
        val rule = "/" + host.root.relativize(f).joinToString("/") + if (Files.isDirectory(f)) "/" else ""
        if (rule.any { it in "*?[]\\\n\r" }) return json(x, 400, mapOf("message" to "This name has special characters, so add it to the ignore file by hand."))
        var changed = false; val to = ignoreFile()
        if (Files.isSymbolicLink(to)) return json(x, 400, mapOf("message" to "${to.fileName} is a link to another file, so it was left alone."))
        host.edit(to) { text ->
            val lines = text.split("\n"); val at = lines.indexOfLast { it.trimEnd() == rule }; changed = (at < 0) == on
            when { !changed -> text; on -> text + (if (text.isEmpty() || text.endsWith("\n")) "" else "\n") + rule + "\n"; else -> lines.filterIndexed { i, _ -> i != at }.joinToString("\n") }
        }
        json(x, 200, mapOf("file" to to.fileName.toString(), "rule" to rule, "changed" to changed))
    }

    /** Only text files that belong to the project: no "..", no links that lead out of it. */
    private fun inside(p: String): Path? {
        val f = host.root.resolve(p).normalize()
        if (!f.startsWith(host.root) || !Files.isRegularFile(f) || !TEXT.containsMatchIn(f.fileName.toString())) return null
        return if (f.toRealPath().startsWith(host.root.toRealPath())) f else null
    }
    private fun read(f: Path): String? = runCatching { Files.readAllBytes(f).toString(Charsets.UTF_8).replace("\r\n", "\n") }.getOrNull()

    private fun events(x: HttpExchange) {
        val q = LinkedBlockingQueue<String>(); clients += q
        x.responseHeaders.add("Content-Type", "text/event-stream"); x.responseHeaders.add("Cache-Control", "no-store"); x.sendResponseHeaders(200, 0)
        try { x.responseBody.apply { write(": hello\n\n".toByteArray()); host.greeting()?.let { write("event: show\ndata: ${gson.toJson(it)}\n\n".toByteArray()) }; flush() }
            while (!closed) { val m = q.poll(15, TimeUnit.SECONDS) ?: ": still here\n\n"; x.responseBody.write(m.toByteArray()); x.responseBody.flush() }
        } catch (_: InterruptedException) { } finally { clients -= q }
    }

    private fun body(x: HttpExchange): JsonObject = gson.fromJson(x.requestBody.readNBytes(4_000_000).toString(Charsets.UTF_8), JsonObject::class.java) ?: JsonObject()
    private fun json(x: HttpExchange, code: Int, value: Any) = reply(x, code, "application/json; charset=utf-8", gson.toJson(value).toByteArray())
    private fun reply(x: HttpExchange, code: Int, type: String, bytes: ByteArray) {
        x.responseHeaders.apply { add("Content-Type", type); add("Cache-Control", "no-store"); add("X-Content-Type-Options", "nosniff"); add("X-Frame-Options", "DENY"); add("Referrer-Policy", "no-referrer") }
        x.sendResponseHeaders(code, if (bytes.isEmpty()) -1 else bytes.size.toLong()); if (bytes.isNotEmpty()) x.responseBody.write(bytes)
    }
    private companion object { val IGNORE = listOf(".codemapignore", ".cbmignore"); val TEXT = Regex("""\.(kt|kts|swift|java|toml|json|md|properties|yml|yaml|gradle|pro)$|^AndroidManifest\.xml$|^Info\.plist$""", RegexOption.IGNORE_CASE) }
}
