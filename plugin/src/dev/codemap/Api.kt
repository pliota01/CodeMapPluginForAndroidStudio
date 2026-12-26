package dev.codemap

import com.intellij.openapi.Disposable
import com.intellij.openapi.extensions.ExtensionPointName
import com.intellij.openapi.extensions.ProjectExtensionPointName
import javax.swing.JComponent

/** What a preview request can come back with. */
sealed interface PreviewResult {
    class Image(val png: ByteArray) : PreviewResult
    /** [state] is one of: indexing, build, failed */
    class Problem(val state: String, val message: String) : PreviewResult
}

/** Draws a @Preview. Only present when Android Studio's design tools are there. */
interface PreviewProvider {
    fun render(path: String, function: String): PreviewResult
    fun build()
    /** [changed] runs after a build, when new pictures can be drawn. */
    fun watchBuilds(parent: Disposable, changed: () -> Unit)
    companion object { val EP = ProjectExtensionPointName<PreviewProvider>("dev.codemap.studio.previews") }
}

/** Shows a web page inside the IDE. Only present when the Web Browser (JCEF) plugin is installed. */
interface BrowserProvider {
    fun supported(): Boolean
    fun open(url: String, parent: Disposable): JComponent
    companion object { val EP = ExtensionPointName<BrowserProvider>("dev.codemap.studio.browser") }
}
