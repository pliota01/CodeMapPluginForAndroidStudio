package dev.codemap

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.fileEditor.FileEditorManagerEvent
import com.intellij.openapi.fileEditor.FileEditorManagerListener
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.ui.components.JBLabel
import com.intellij.ui.content.ContentFactory
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import javax.swing.JButton
import javax.swing.JComponent
import javax.swing.JPanel

class MapWindow : ToolWindowFactory, DumbAware {
    override fun createToolWindowContent(project: Project, window: ToolWindow) {
        val service = MapService.of(project)
        val panel = JPanel(BorderLayout())
        val content = ContentFactory.getInstance().createContent(panel, "", false)
        content.setDisposer(com.intellij.openapi.util.Disposer.newDisposable("Code Map panel"))
        val url = service.start().url
        val browser = BrowserProvider.EP.extensionList.firstOrNull()
        val view: JComponent = try { if (browser != null && browser.supported()) browser.open(url, content.disposer!!) else noBrowser(service) }
            catch (e: Exception) { service.warn("Could not open the built-in browser", e); noBrowser(service) } catch (e: LinkageError) { service.warn("Could not open the built-in browser", e); noBrowser(service) }
        panel.add(view, BorderLayout.CENTER)
        window.contentManager.addContent(content)
        window.setTitleActions(listOf(object : AnAction("Open in Web Browser", "Open the same map in your web browser", AllIcons.General.Web), DumbAware {
            override fun actionPerformed(e: AnActionEvent) = service.openInBrowser()
            override fun getActionUpdateThread() = ActionUpdateThread.BGT
        }))
    }

    private fun noBrowser(service: MapService): JComponent = JPanel(GridBagLayout()).apply {
        border = JBUI.Borders.empty(20)
        val at = GridBagConstraints().apply { gridx = 0; insets = JBUI.insets(6) }
        add(JBLabel("<html><div style='text-align:center;width:240px'>To show the map in this panel, install the plugin <b>Web Browser (JCEF)</b> from Settings, Plugins, then restart Android Studio.</div></html>"), at)
        add(JButton("Open the Map in Your Browser").apply { addActionListener { service.openInBrowser() } }, at)
    }
}

/** Lets the map follow the file that is open in the editor. */
class EditorWatcher(private val project: Project) : FileEditorManagerListener {
    override fun selectionChanged(event: FileEditorManagerEvent) { project.getServiceIfCreated(MapService::class.java)?.current(event.newFile) }
}

class ShowInMap : AnAction(), DumbAware {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT
    override fun update(e: AnActionEvent) { val f = e.getData(CommonDataKeys.VIRTUAL_FILE); e.presentation.isEnabledAndVisible = e.project != null && f != null && !f.isDirectory && f.extension in setOf("kt", "swift", "java", "kts") }
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return; val file = e.getData(CommonDataKeys.VIRTUAL_FILE) ?: return
        val line = e.getData(CommonDataKeys.EDITOR)?.caretModel?.logicalPosition?.line ?: -1
        MapService.of(project).show(file, line); ToolWindowManager.getInstance(project).getToolWindow("Code Map")?.show()
    }
}
