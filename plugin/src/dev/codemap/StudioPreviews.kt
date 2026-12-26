package dev.codemap

import com.android.ide.common.rendering.api.SessionParams
import com.android.resources.ResourceFolderType
import com.android.tools.idea.compose.preview.AnnotationFilePreviewElementFinder
import com.android.tools.idea.configurations.ConfigurationManager
import com.android.tools.idea.projectsystem.ProjectSystemBuildManager
import com.android.tools.idea.projectsystem.getModuleSystem
import com.android.tools.idea.projectsystem.getProjectSystem
import com.android.tools.idea.rendering.AndroidBuildTargetReference
import com.android.tools.idea.rendering.AndroidFacetRenderModelModule
import com.android.tools.idea.rendering.StudioRenderService
import com.android.tools.idea.util.findAndroidModule
import com.android.tools.preview.ComposePreviewElementInstance
import com.android.tools.preview.applyTo
import com.android.tools.preview.config.getDefaultPreviewDevice
import com.android.tools.rendering.RenderResult
import com.android.tools.rendering.parsers.RenderXmlFileSnapshot
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.DumbService
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.openapi.vfs.LocalFileSystem
import kotlinx.coroutines.runBlocking
import org.jetbrains.android.facet.AndroidFacet
import org.jetbrains.android.uipreview.ModuleClassLoaderOverlays
import org.jetbrains.android.uipreview.StudioModuleClassLoaderManager
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Draws a @Preview with the renderer behind Android Studio's own preview panel.
 *
 * That renderer has no public plugin API, so all use of it is in this one file. If a new Android Studio
 * changes it, pictures stop but the map keeps working. The order of calls follows LiveRenderer and
 * RenderModelResolver in Compose Preview Gallery (github.com/omerdurmaz2/preview-gallery, Apache License 2.0).
 */
class StudioPreviews(private val project: Project) : PreviewProvider {
    @Volatile private var lastBuild = 0L
    @Volatile private var building = false
    private val one = ReentrantLock() // one picture at a time, so typing stays smooth

    override fun build() = manager().compileProject()
    override fun watchBuilds(parent: Disposable, changed: () -> Unit) = manager().addBuildListener(parent, object : ProjectSystemBuildManager.BuildListener {
        override fun buildStarted(mode: ProjectSystemBuildManager.BuildMode) { building = true }
        override fun buildCompleted(result: ProjectSystemBuildManager.BuildResult) { building = false; if (result.status == ProjectSystemBuildManager.BuildStatus.SUCCESS) { lastBuild = System.currentTimeMillis(); changed() } }
    })
    private fun manager() = project.getProjectSystem().getBuildManager()

    override fun render(path: String, function: String): PreviewResult = one.withLock {
        if (project.isDisposed) return problem("failed", "The project is closed.")
        if (DumbService.isDumb(project)) return problem("indexing", "Android Studio is still indexing.")
        if (building) return problem("indexing", "A build is running.")
        try { draw(path, function) } catch (e: com.intellij.openapi.progress.ProcessCanceledException) { problem("indexing", "Android Studio is busy.") }
        catch (e: LinkageError) { throw e } catch (e: Exception) { thisLogger().warn("Preview $function", e); problem("failed", e.message ?: e.javaClass.simpleName) }
    }

    /** Draws once, and once more if Android Studio was using an older compiled copy of the file than the last build made. */
    private fun draw(path: String, function: String): PreviewResult {
        val file = LocalFileSystem.getInstance().findFileByNioFile(Path.of(path)) ?: return problem("failed", "File not found")
        val facet = ReadAction.computeBlocking<AndroidFacet?, RuntimeException> { ProjectFileIndex.getInstance(project).getModuleForFile(file)?.findAndroidModule()?.let { AndroidFacet.getInstance(it) } }
            ?: return problem("failed", "This module has no Android target, and Android Studio needs one to draw previews.")
        val target = AndroidBuildTargetReference.from(facet, file)
        if (lastBuild > quickCopy(target)) useBuild(target, facet)
        val found = runBlocking { AnnotationFilePreviewElementFinder.findPreviewElements(project, file) }.filter { it.methodFqn.substringAfterLast('.') == function }
        val element: ComposePreviewElementInstance<*> = found.firstNotNullOfOrNull { it.resolve().firstOrNull() } ?: return problem("failed", "Android Studio does not list this preview.")
        val first = drawOnce(file, target, element, false); if (first != null) return first
        val build = problem("build", "Build the project to draw this preview."); val there = inBuild(facet, element.methodFqn); if (there == false) return build
        useBuild(target, facet)
        return drawOnce(file, target, element, true) ?: if (there == null) build else problem("failed", "Android Studio is still using an older copy of this file. Open the file once, then build again.")
    }

    /** When the newest quick copy was made. The live preview panel compiles single files into such copies, and they win over the build until they are dropped. */
    private fun quickCopy(target: AndroidBuildTargetReference): Long =
        ModuleClassLoaderOverlays.getInstance(target.buildTarget).state.paths.maxOfOrNull { p -> runCatching { Files.getLastModifiedTime(Path.of(p)).toMillis() }.getOrDefault(0L) } ?: Long.MAX_VALUE

    private fun useBuild(target: AndroidBuildTargetReference, facet: AndroidFacet) {
        ModuleClassLoaderOverlays.getInstance(target.buildTarget).invalidateOverlayPaths()
        StudioModuleClassLoaderManager.get().clearCache(facet.module)
    }

    /** Whether the last build's class has this function (null when the class can't be found), private ones included: names are stored as plain text in a class file. */
    private fun inBuild(facet: AndroidFacet, method: String): Boolean? {
        val bytes = facet.module.getModuleSystem().moduleClassFileFinder.findClassFile(method.substringBeforeLast('.'))?.content ?: return null
        return method.substringAfterLast('.') in String(bytes, Charsets.ISO_8859_1)
    }

    /** Null means the compiled code for it is missing. */
    private fun drawOnce(file: com.intellij.openapi.vfs.VirtualFile, target: AndroidBuildTargetReference, element: ComposePreviewElementInstance<*>, last: Boolean): PreviewResult? {
        val facet = target.facet
        val service = StudioRenderService.getInstance(project); val log = service.createLogger(project)
        val (module, look) = ReadAction.computeBlocking<Pair<AndroidFacetRenderModelModule, com.android.tools.configurations.Configuration>, RuntimeException> {
            val c = ConfigurationManager.getOrCreateInstance(facet.module).getConfiguration(file); element.applyTo(c) { it.settings.getDefaultPreviewDevice() }
            AndroidFacetRenderModelModule(target) to c
        }
        var b = service.taskBuilder(module, look, log).withPsiFile(RenderXmlFileSnapshot(project, "code_map_preview.xml", ResourceFolderType.LAYOUT, element.toPreviewXml().buildString()))
        if (!element.displaySettings.showDecoration) b = b.disableDecorations().withRenderingMode(SessionParams.RenderingMode.SHRINK)
        val task = b.withLayoutScanner(false).doNotReportOutOfDateUserClasses().disableSecurityManager().build().wait() ?: return problem("failed", "Android Studio could not start the renderer.")
        try {
            // measure, lay out, let the first frame's work finish, then take the picture
            for (step in 0..1) { val r = (if (step == 0) task.inflate() else task.render()).wait() ?: return problem("failed", "The preview took too long."); if (!r.renderResult.isSuccess) return failed(r); r.dispose() }
            val end = System.nanoTime() + 150_000_000; var frame = 0L
            while (System.nanoTime() < end) { frame += 16_000_000; if (task.executeCallbacks(frame).wait()?.hasMoreCallbacks() != true) break }
            val r = task.render().wait() ?: return problem("failed", "The preview took too long.")
            if (!r.renderResult.isSuccess) return failed(r)
            val image = r.renderedImage.copy
            if (image == null || image.width <= 1 || image.height <= 1 || !last && r.logger.missingClasses.isNotEmpty()) return failed(r)
            return PreviewResult.Image(previewPng(image))
        } finally { task.disposeAsync() }
    }

    private fun failed(r: RenderResult): PreviewResult? {
        val missing = r.logger.missingClasses; if (missing.isNotEmpty()) { thisLogger().info("Preview is missing classes: ${missing.take(5)}"); return null }
        val cause = r.renderResult.exception ?: r.logger.brokenClasses.values.firstOrNull(); if (cause != null) thisLogger().info("Preview could not be drawn", cause)
        if (generateSequence(cause) { it.cause }.any { it is ClassNotFoundException || it is NoSuchMethodException }) return null
        val root = generateSequence(cause) { it.cause }.lastOrNull()
        return problem("failed", (root?.let { it.message ?: it.javaClass.simpleName } ?: r.renderResult.errorMessage ?: "This preview does not draw in Android Studio either.").take(200))
    }

    private fun problem(state: String, message: String) = PreviewResult.Problem(state, message)
    private fun <T> CompletableFuture<T>.wait(): T? = try { get(40, TimeUnit.SECONDS) } catch (e: java.util.concurrent.TimeoutException) { null } catch (e: java.util.concurrent.ExecutionException) { throw (e.cause as? Exception ?: e) }
}
