package dev.codemap

import java.nio.file.Files
import java.nio.file.Path

/** Runs the plugin's local server without Android Studio, for test.sh. Prints what the IDE would be asked to do. */
fun main(args: Array<String>) {
    val host = object : Host {
        override val root = Path.of(args[0]).toRealPath()
        override val name = "Notes"
        override fun unsaved() = emptyMap<String, Pair<Long, String>>()
        override fun open(file: Path, line: Int, keep: Boolean) = println("OPEN ${file.fileName} $line $keep")
        override fun edit(file: Path, change: (String) -> String) {
            Files.writeString(file, change(if (Files.exists(file)) Files.readString(file) else ""))
        }
        override fun openInBrowser() = println("BROWSER")
        override fun preview(file: Path, function: String) = PreviewResult.Problem("build", "Build the project to draw this preview.")
        override fun build() = println("BUILD")
        override fun greeting(): Map<String, Any?>? = null
        override fun warn(message: String, error: Throwable) = println("WARN $message $error")
    }
    val server = MapServer(host)
    println("URL ${server.url}")
    while (readlnOrNull() != null) Unit
    server.stop()
}
