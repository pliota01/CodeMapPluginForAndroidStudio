# Code Map

A 3D map of your codebase, inside Android Studio or in a browser. Made for Kotlin Multiplatform, Android and SwiftUI projects.

![All screens of a project, with arrows for navigation](docs/all-screens.png)

- **Screens view:** each screen stands next to its view model, state, events and components. Arrows show which screen leads to which.
- **Shared components:** zoom into a screen to see only the shared components it uses, on their own base below it.
- **Folders view:** folders open like platforms, with the main files in front and the helpers behind them.
- **Real code:** every card shows the file's own source, in colour, with links to what it uses and what uses it.
- **Compose previews (plugin only):** your existing `@Preview`s are drawn by Android Studio and shown next to the code.
- **No AI and no cloud:** the map is worked out from your files, on your computer. The plugin's local server only answers your own machine.

![One screen with the shared components it uses](docs/one-screen.png)

## Install the plugin

You need Android Studio 2026.2 or later.

1. Download `code-map-plugin.zip` from this repo's Releases. Don't unzip it.
2. In Android Studio, open **Settings > Plugins**, click the gear icon and choose **Install Plugin from Disk**.
3. Pick the zip, restart, and open **Code Map** on the right edge of the window.

Build your project once so the previews can be drawn.

## Use it

- Scroll in over a screen or folder to go inside it, and scroll out to come back.
- Click a card to see its code. Double-click it to keep the file open in the editor.
- **Hide code** makes the map open files in the editor instead of its own panel.
- Click a preview to enlarge it.
- Right-click a file or folder and choose **Add to ignore file** to take it off the map.

### The ignore file

Put a `.codemapignore` in your project's top folder, with the same patterns as `.gitignore`. `.gitignore` is read too, and so is `.cbmignore`.

```gitignore
/tools/
*Test*
```

## Use it in a browser

Download [`plugin/res/web/map.html`](plugin/res/web/map.html) and open it. It is one file that works offline. It starts with a demo project; click **Open project** to pick your own folder. Previews aren't drawn there.

## Good to know

- The plugin has been used on macOS with Android Studio 2026.2.3. Other systems are untested.
- Previews use internal parts of Android Studio, so an update can break them. The rest of the map would keep working.
- SwiftUI files are on the map, but their previews aren't drawn.
- Only Kotlin and Swift are read closely. Other files appear without links.

## Build it yourself

| Folder | What it holds |
|---|---|
| `web` | The map page. `src/analyze.js` reads the code and `src/app.js` draws it. |
| `plugin` | The Android Studio plugin, in Kotlin. |
| `test-project` | A small made-up app that the tests read. |

The map page needs Node 22 or later. Run this after changing anything in `web/src`:

```bash
cd web
npm ci
npm run build   # writes plugin/res/web/map.html
npm test
```

The plugin is built with the Java and Kotlin inside Android Studio, so there is nothing else to install:

```bash
cd plugin
./build.sh "/Applications/Android Studio.app/Contents"   # writes out/code-map-plugin.zip
./test.sh "/Applications/Android Studio.app/Contents"    # also needs Python 3
```

## Licence

Code Map is open source under the [MIT License](LICENSE). You may use, change, share and sell it, as long as you keep the copyright and licence text.

Parts made by others keep their own licences, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
