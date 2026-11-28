import QtQuick
import Quickshell
import Quickshell.Io
import "logic.js" as Logic

// What Omarchy says about workspace numbering (docs/specs/2026-11-24-workspace-mode-design.md).
// Read-only: every file here is Omarchy's, and nothing in this component writes.
//
//   monitors/workspaces            block registry, `block<TAB>connector<TAB>identity` per line
//   monitor-workspaces             the same registry where Omarchy 4.5.0 keeps it
//   toggles/no-monitor-workspaces  exists = per-monitor workspaces switched off
//   monitors/global-workspaces     "1" = the same, published by Omarchy itself
//
// The last two are not in any released Omarchy: they are the two shapes the open upstream toggle
// proposals take, and the first is already what the classic-workspaces plugin writes. Reading a
// file that never appears costs nothing; not reading one that does would number a global desktop
// per monitor.
//
// `blocks` is the registry only. Whether to ACT on it is Logic.effectiveBlocks' decision, made
// against the compositor's workspaces — the registry exists on a global desktop too.
QtObject {
    id: ws
    property var blocks: ({})
    // Omarchy, or a toggle plugin, says per-monitor workspaces are off.
    readonly property bool global: optOutPresent || globalFlag
    signal changed()

    readonly property string stateDir:
        (Quickshell.env("XDG_STATE_HOME") || Quickshell.env("HOME") + "/.local/state") + "/omarchy"

    // null = that file did not load. The newer path wins whenever it loaded at all, even empty:
    // an old file left beside it is a registry nothing updates any more.
    property var currentText: null
    property var legacyText: null
    property bool optOutPresent: false
    property bool globalFlag: false

    // What the four files currently add up to. `changed` fires only when that differs from last
    // time: refresh() reloads all four on every open, and four unconditional signals would be
    // four rebuilds (and four digit-latch resets) for a registry that says what it said before.
    property string seen: ""
    function apply() {
        var src = currentText !== null ? currentText : (legacyText || "")
        var now = (global ? "g" : "p") + "\n" + src
        if (now === seen) return
        seen = now
        blocks = Logic.parseBlocks(src)
        changed()
    }

    // FileView watches a file's PARENT DIRECTORY (see OmascapeLocks.refresh): where that directory
    // does not exist when the view is created — `monitors/` on Omarchy 4.5.0, `toggles/` until a
    // toggle is first used — the watch never attaches and no change is ever reported. So the
    // overview re-reads all four on every open; the watches are what keeps an open one current.
    function refresh() {
        currentFile.reload(); legacyFile.reload(); optOutFile.reload(); globalFile.reload()
    }

    property FileView currentFile: FileView {
        path: ws.stateDir + "/monitors/workspaces"
        watchChanges: true
        printErrors: false
        onLoaded: { ws.currentText = text(); ws.apply() }
        onLoadFailed: { ws.currentText = null; ws.apply() }
        onFileChanged: reload()
    }
    property FileView legacyFile: FileView {
        path: ws.stateDir + "/monitor-workspaces"
        watchChanges: true
        printErrors: false
        onLoaded: { ws.legacyText = text(); ws.apply() }
        onLoadFailed: { ws.legacyText = null; ws.apply() }
        onFileChanged: reload()
    }
    property FileView optOutFile: FileView {
        path: ws.stateDir + "/toggles/no-monitor-workspaces"
        watchChanges: true
        printErrors: false
        onLoaded: { ws.optOutPresent = true; ws.apply() }
        onLoadFailed: { ws.optOutPresent = false; ws.apply() }
        onFileChanged: reload()
    }
    property FileView globalFile: FileView {
        path: ws.stateDir + "/monitors/global-workspaces"
        watchChanges: true
        printErrors: false
        onLoaded: { ws.globalFlag = (text().trim() === "1"); ws.apply() }
        onLoadFailed: { ws.globalFlag = false; ws.apply() }
        onFileChanged: reload()
    }
}
