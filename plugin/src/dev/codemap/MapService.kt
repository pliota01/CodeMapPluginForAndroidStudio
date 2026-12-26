package dev.codemap

import com.intellij.ide.BrowserUtil
import com.intellij.ide.ui.UISettings
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.fileEditor.ex.FileEditorManagerEx
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.util.Alarm
import java.nio.file.Path

/** One per project: starts the server the first time the map is opened and keeps it told about edits. */
@Service(Service.Level.PROJECT)
class MapService(private val project: Project) : Disposable, Host {
    override val root: Path = Path.of(project.guessProjectDir()?.path ?: project.basePath ?: error("Code Map needs a project folder")).toAbsolutePath().normalize()
    override val name: String get() = project.name
    private var server: MapServer? = null
    private val alarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)
    /** Shown as soon as a map connects, for "Show in Code Map" on a closed map. */
    @Volatile private var waiting: Map<String, Any?>? = null

    @Synchronized fun start(): MapServer = server ?: MapServer(this).also { s ->
        server = s
        val bus = project.messageBus.connect(this)
        bus.subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener { override fun after(events: List<VFileEvent>) { if (events.any { it.path.startsWith(root.toString()) && "/build/" !in it.path }) changed(400) } })
        EditorFactory.getInstance().eventMulticaster.addDocumentListener(object : DocumentListener { override fun documentChanged(e: DocumentEvent) { val f = FileDocumentManager.getInstance().getFile(e.document); if (f != null && f.path.startsWith(root.toString())) changed(900) } }, this)
        PreviewProvider.EP.getExtensions(project).forEach { p -> guarded { p.watchBuilds(this) { s.send("built") } } }
    }

    private fun changed(delay: Int) { alarm.cancelAllRequests(); alarm.addRequest({ server?.send("changed") }, delay) }

    fun show(file: VirtualFile, line: Int) { val p = start().relative(Path.of(file.path)) ?: return; val at = mapOf("path" to p, "line" to line); if (start().connected) start().send("show", at) else waiting = at }
    override fun greeting() = waiting.also { waiting = null }
    fun current(file: VirtualFile?) { val s = server ?: return; val p = file?.takeIf { it.isInLocalFileSystem }?.let { s.relative(Path.of(it.path)) } ?: return; s.send("current", mapOf("path" to p)) }

    override fun unsaved(): Map<String, Pair<Long, String>> = ReadAction.computeBlocking<Map<String, Pair<Long, String>>, RuntimeException> {
        val docs = FileDocumentManager.getInstance(); val s = server ?: return@computeBlocking emptyMap()
        docs.unsavedDocuments.mapNotNull { d -> val f = docs.getFile(d)?.takeIf { it.isInLocalFileSystem } ?: return@mapNotNull null; val p = s.relative(Path.of(f.path)) ?: return@mapNotNull null; p to (d.modificationStamp to d.text) }.toMap()
    }
    /** The file opened by a single tap, and its text's stamp then. Used on the UI thread only. */
    private var passing: Pair<VirtualFile, Long>? = null

    override fun open(file: Path, line: Int, keep: Boolean) = ApplicationManager.getApplication().invokeLater({
        (LocalFileSystem.getInstance().findFileByNioFile(file) ?: LocalFileSystem.getInstance().refreshAndFindFileByNioFile(file))?.let { f ->
            val before = passing; val wasOpen = FileEditorManager.getInstance(project).isFileOpen(f)
            if (keep) { if (before?.first == f) passing = null } else if (before?.first != f) passing = if (wasOpen) null else f to stamp(f)
            OpenFileDescriptor(project, f, maxOf(0, line), 0).setUsePreviewTab(!keep).navigate(keep) // a single tap leaves the keyboard with the map
            if (!keep && before != null && before.first != f && !inUse(before)) FileEditorManager.getInstance(project).closeFile(before.first)
        }
    }, project.disposed)
    private fun stamp(f: VirtualFile) = FileDocumentManager.getInstance().getDocument(f)?.modificationStamp ?: 0L
    /** Edited or pinned since, or turned into an ordinary tab by hand: then it is no longer ours to close. */
    private fun inUse(p: Pair<VirtualFile, Long>): Boolean {
        val (f, was) = p; if (!f.isValid || !FileEditorManager.getInstance(project).isFileOpen(f)) return true
        if (stamp(f) != was) return true
        return try {
            val windows = FileEditorManagerEx.getInstanceEx(project).windows.filter { it.getComposite(f) != null }
            windows.any { it.isFilePinned(f) } || UISettings.getInstance().openInPreviewTabIfPossible && windows.none { it.getComposite(f)?.isPreview == true }
        } catch (e: LinkageError) { warn("Code Map: editor tabs have changed", e); false }
    }
    override fun edit(file: Path, change: (String) -> String) {
        var failed: Exception? = null
        ApplicationManager.getApplication().invokeAndWait {
            try {
                WriteCommandAction.writeCommandAction(project).withName("Change Ignore File").run<java.io.IOException> {
                    val dir = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(file.parent) ?: throw java.io.IOException("The project folder was not found")
                    val f = dir.findChild(file.fileName.toString()) ?: dir.createChildData(this, file.fileName.toString())
                    val docs = FileDocumentManager.getInstance(); val doc = docs.getDocument(f)
                    if (doc != null) { val now = doc.text; val next = change(now); if (next != now) { doc.setText(next); docs.saveDocument(doc) } }
                    else { val now = VfsUtilCore.loadText(f); val next = change(now); if (next != now) VfsUtil.saveText(f, next) }
                }
            } catch (e: Exception) { failed = e }
        }
        failed?.let { throw it }
    }
    override fun openInBrowser() = BrowserUtil.browse(start().url)
    override fun preview(file: Path, function: String): PreviewResult {
        val p = PreviewProvider.EP.getExtensions(project).firstOrNull() ?: return PreviewResult.Problem("failed", "Android Studio's design tools are not available here.")
        return try { p.render(file.toString(), function) } catch (e: LinkageError) { warn("This version of Android Studio has a different preview renderer", e); PreviewResult.Problem("failed", "This version of Android Studio has a different preview renderer.") }
    }
    override fun build() { PreviewProvider.EP.getExtensions(project).firstOrNull()?.let { p -> guarded { p.build() } } }
    override fun warn(message: String, error: Throwable) = thisLogger().warn(message, error)
    private inline fun guarded(f: () -> Unit) = try { f() } catch (e: LinkageError) { warn("Code Map: part of Android Studio has changed", e) }
    override fun dispose() { server?.stop() }

    companion object { fun of(project: Project): MapService = project.service() }
}
