package dev.codemap

import com.intellij.openapi.Disposable
import com.intellij.openapi.util.Disposer
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import javax.swing.JComponent

class JcefBrowser : BrowserProvider {
    override fun supported() = JBCefApp.isSupported()
    override fun open(url: String, parent: Disposable): JComponent { val b = JBCefBrowser(url); Disposer.register(parent, b); return b.component }
}
