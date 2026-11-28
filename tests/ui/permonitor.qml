import QtQuick
import QtTest

// Workspace numbering (docs/specs/2026-11-24-workspace-mode-design.md): the QML side of the mode
// decision. Follows tests/ui/monitors.qml (seed two monitors, read view.boxes) and
// tests/ui/activate.qml (keyClick, then assert on view.compositor.commands). Omarchy's files are
// the fixture's OmascapeWorkspaces stub: `testWorkspaces.feed(text)` stands in for Omarchy
// writing its block registry, `setGlobal(true)` for a numbering toggle switching it off.
TestCase {
    id: tc
    name: "PerMonitor"
    when: windowShown
    width: 1200; height: 800; visible: true
    property var view
    property var edp
    property var hdmi
    readonly property string twoBlocks: "0\teDP-1\tBOE NE153QDM-NZ2\n1\tHDMI-A-1\tSamsung X\n"

    Component { id: overview; Overview {} }

    function client(addr, cls, x) {
        return { address: addr, at: [x, 100], size: [400, 400], floating: false,
                 title: cls, "class": cls, fullscreen: 0 }
    }
    function monitor(name, x, active) {
        return { name: name, x: x, y: 0, width: 1920, height: 1080, scale: 1,
                 lastIpcObject: { reserved: [0, 26, 0, 0], transform: 0,
                                  activeWorkspace: { id: active }, specialWorkspace: { id: 0, name: "" } } }
    }
    function wsRow(id, mon, clients) {
        return { id: id, name: String(id), monitor: mon,
                 toplevels: { values: clients.map(function (c) { return { lastIpcObject: c } }) } }
    }
    // Omarchy 4.5 per-monitor layout: eDP-1 owns 1..10, HDMI-A-1 owns 11..20.
    function seedPerMonitor(v, focused) {
        edp = monitor("eDP-1", 0, 1); hdmi = monitor("HDMI-A-1", 1920, 11)
        v.compositor.monitors = { values: [edp, hdmi] }
        v.compositor.focusedMonitor = focused === "HDMI-A-1" ? hdmi : edp
        v.compositor.focusedWorkspace = { id: focused === "HDMI-A-1" ? 11 : 1 }
        v.compositor.workspaces = { values: [
            wsRow(1, edp, [client("0xA", "alpha", 100)]),
            wsRow(11, hdmi, [client("0xB", "bravo", 2100)]),
            wsRow(12, hdmi, [client("0xC", "charlie", 2100)]) ] }
    }
    // Global workspaces on Omarchy 4.5 (the reconcile-stub workaround): the registry still exists
    // and still names both monitors, but 1-5 are pinned to HDMI-A-1 and 6-10 to eDP-1.
    function seedGlobalLayout(v) {
        edp = monitor("eDP-1", 0, 6); hdmi = monitor("HDMI-A-1", 1920, 1)
        v.compositor.monitors = { values: [edp, hdmi] }
        v.compositor.focusedMonitor = edp
        v.compositor.focusedWorkspace = { id: 6 }
        var rows = []
        for (var i = 1; i <= 5; i++) rows.push(wsRow(i, hdmi, i === 1 ? [client("0xA", "alpha", 2100)] : []))
        for (var j = 6; j <= 10; j++) rows.push(wsRow(j, edp, j === 6 ? [client("0xB", "bravo", 100)] : []))
        v.compositor.workspaces = { values: rows }
    }
    function start(seedFn, arg, text, activate, pad, mode) {
        view = createTemporaryObject(overview, tc)
        verify(view !== null)
        view.motion.scale = 0
        seedFn(view, arg)
        if (text !== null) view.testWorkspaces.feed(text)
        view.testConfig.activate = activate || "enter"
        view.testConfig.workspaces = pad || 0
        view.testConfig.workspaceMode = mode || "auto"
        view.open()
        wait(400)
        view.compositor.commands = []
    }
    function cleanup() { if (view) view.close() }
    function boxIds(monName) {
        var ids = []
        for (var i = 0; i < view.boxes.length; i++)
            if (!monName || view.boxes[i].monitorName === monName) ids.push(view.boxes[i].workspaceId)
        ids.sort(function (a, b) { return a - b })
        return ids
    }
    function labels(monName) { return boxIds(monName).map(function (id) { return view.wsLabel(id) }) }
    function boxFor(id) {
        for (var i = 0; i < view.boxes.length; i++) if (view.boxes[i].workspaceId === id) return view.boxes[i]
        return null
    }
    function last() { var c = view.compositor.commands; return c.length ? c[c.length - 1] : "" }
    function allCommands() { return view.compositor.commands.join(" || ") }

    // ---- the mode decision ---------------------------------------------------------------------
    function test_a_no_registry_keeps_global_numbering() {
        start(seedPerMonitor, "eDP-1", null, "enter", 10)
        compare(Object.keys(view.blockByMon).length, 0)
        compare(view.wsLabel(11), "11")
        keyClick(Qt.Key_2)
        compare(last(), 'hl.dsp.focus({ workspace = "2" })')
    }
    function test_a_a_registry_naming_only_absent_monitors_is_global() {
        start(seedPerMonitor, "eDP-1", "0\tDP-7\tGone\n", "enter", 10)
        compare(Object.keys(view.blockByMon).length, 0)
    }
    function test_a_the_overview_rereads_omarchys_files_on_every_open() {
        start(seedPerMonitor, "eDP-1", twoBlocks)
        var n = view.testWorkspaces.refreshes
        verify(n >= 1, "a watch on a directory that did not exist yet never fires")
        view.close(); wait(50); view.open(); wait(100)
        compare(view.testWorkspaces.refreshes, n + 1)
    }
    function test_a_per_monitor_layout_is_followed() {
        start(seedPerMonitor, "eDP-1", twoBlocks, "enter", 10)
        compare(view.blockByMon["eDP-1"], 0); compare(view.blockByMon["HDMI-A-1"], 1)
        compare(boxIds("eDP-1"), [1,2,3,4,5,6,7,8,9,10])
        compare(boxIds("HDMI-A-1"), [11,12,13,14,15,16,17,18,19,20])
        compare(labels("HDMI-A-1"), ["1","2","3","4","5","6","7","8","9","0"])
        compare(view.wsLabel(-2), "S")
    }
    // The regression the first version of this feature shipped: a global desktop whose registry
    // names both monitors was read as per-monitor. Ten phantom wells, duplicate labels, digits
    // sent to 11-20, and a click on workspace 1 dragged it to the other screen.
    function test_a_a_global_layout_stays_global_despite_the_registry() {
        start(seedGlobalLayout, null, twoBlocks, "enter", 10)
        compare(Object.keys(view.blockByMon).length, 0)
        compare(boxIds(), [1,2,3,4,5,6,7,8,9,10])
        compare(labels("HDMI-A-1"), ["1","2","3","4","5"])
        compare(view.digitBase(), 0)
        keyClick(Qt.Key_1)
        compare(last(), 'hl.dsp.focus({ workspace = "1" })')
    }
    function test_a_an_upstream_global_signal_wins_over_the_registry() {
        start(seedPerMonitor, "HDMI-A-1", twoBlocks, "enter", 10)
        verify(Object.keys(view.blockByMon).length > 0)
        view.testWorkspaces.setGlobal(true)
        wait(100)
        compare(Object.keys(view.blockByMon).length, 0, "and it takes effect while open")
        compare(view.wsLabel(11), "11"); compare(view.digitBase(), 0)
    }
    function test_a_the_setting_overrides_detection_both_ways() {
        start(seedPerMonitor, "HDMI-A-1", twoBlocks, "enter", 10, "global")
        compare(Object.keys(view.blockByMon).length, 0)
        view.testConfig.workspaceMode = "auto"
        wait(100)
        compare(view.blockByMon["HDMI-A-1"], 1, "a setting change rebuilds an open overview")
        view.close(); wait(50)
        start(seedGlobalLayout, null, twoBlocks, "enter", 10, "per-monitor")
        compare(view.blockByMon["HDMI-A-1"], 1)
    }
    // A monitor plugged in while the overview is open: Omarchy rewrites the registry, and the
    // compositor events of the hotplug can all land before the file does.
    function test_a_a_registry_change_while_open_renumbers_at_once() {
        start(seedPerMonitor, "eDP-1", null, "enter", 10)
        compare(view.wsLabel(11), "11")
        view.testWorkspaces.feed(twoBlocks)
        wait(100)
        compare(view.wsLabel(11), "1")
        compare(boxIds("HDMI-A-1").length, 10)
    }

    // ---- digits --------------------------------------------------------------------------------
    function test_c_a_digit_reaches_the_focused_monitors_block() {
        start(seedPerMonitor, "HDMI-A-1", twoBlocks, "enter", 10)
        compare(view.digitBase(), 10)
        keyClick(Qt.Key_2)                                   // 12 exists
        compare(view.compositor.commands.length, 1)
        verify(last().indexOf('run(hl.dsp.focus({ workspace = "12" }))') >= 0, last())
    }
    function test_c_select_digit_twice_enters_the_same_blocks_workspace() {
        start(seedPerMonitor, "HDMI-A-1", twoBlocks, "select", 10)
        keyClick(Qt.Key_2)
        compare(view.selectedId, 12); compare(view.compositor.commands.length, 0)
        keyClick(Qt.Key_2)
        verify(last().indexOf('workspace = "12"') >= 0, last())
    }
    // "2" selects 12; monitor focus crosses to the other screen; "2" again must SELECT that
    // screen's 2, not enter it — the latch is a key, and the key changed meaning.
    function test_c_the_latch_does_not_survive_focus_changing_monitor() {
        start(seedPerMonitor, "HDMI-A-1", twoBlocks, "select", 10)
        keyClick(Qt.Key_2)
        compare(view.selectedId, 12)
        view.compositor.focusedMonitor = edp
        keyClick(Qt.Key_2)
        compare(view.selectedId, 2)
        compare(view.compositor.commands.length, 0, "nothing entered: " + allCommands())
    }
    // A monitor the registry does not name yet shows 11.. but has no block line.
    function test_c_an_unlisted_monitor_uses_the_block_it_is_showing() {
        start(seedPerMonitor, "HDMI-A-1", "0\teDP-1\tBOE\n", "enter", 10)
        compare(view.digitBase(), 10)
    }

    // ---- jumps never move a workspace ----------------------------------------------------------
    function test_j_an_existing_workspace_is_focused_where_it_is() {
        start(seedPerMonitor, "eDP-1", twoBlocks, "enter", 10)
        view.jump(11)
        var c = last()
        verify(c.indexOf("o.workspaces") < 0, "no Omarchy reclaim: " + c)
        verify(c.indexOf("workspace.move") < 0, c)
        verify(c.indexOf('run(hl.dsp.focus({ workspace = "11" }))') >= 0, c)
        verify(c.indexOf("jump failed") >= 0, "guarded and reported (ADR-0002)")
    }
    function test_j_a_missing_workspace_opens_on_its_owner() {
        start(seedPerMonitor, "eDP-1", twoBlocks, "enter", 10)
        view.jump(15)
        verify(last().indexOf('run(hl.dsp.focus({ monitor = "HDMI-A-1" }))') >= 0, last())
    }
    // 13 sits on eDP-1 while its owner is unplugged: a real guest. It keeps its id as a label
    // (eDP-1 has a "3" of its own), and jumping to it is a plain focus.
    function test_j_a_guest_keeps_its_id_and_is_focused_in_place() {
        view = createTemporaryObject(overview, tc)
        view.motion.scale = 0
        edp = monitor("eDP-1", 0, 3)
        view.compositor.monitors = { values: [edp] }
        view.compositor.focusedMonitor = edp
        view.compositor.focusedWorkspace = { id: 3 }
        view.compositor.workspaces = { values: [
            wsRow(3, edp, [client("0xA", "alpha", 100)]), wsRow(13, edp, [client("0xB", "bravo", 100)]) ] }
        view.testWorkspaces.feed("0\teDP-1\tBOE\n1\t\tSamsung X\n")
        view.open(); wait(400); view.compositor.commands = []
        compare(view.wsLabel(3), "3"); compare(view.wsLabel(13), "13")
        view.jump(13)
        compare(last(), 'hl.dsp.focus({ workspace = "13" })')
    }

    // ---- drops ---------------------------------------------------------------------------------
    function test_d_a_drop_onto_an_empty_well_is_one_homed_chunk() {
        start(seedPerMonitor, "eDP-1", twoBlocks, "enter", 10)
        var b = boxFor(13); verify(b !== null)
        view.submitDrop("0xA", 13, b.x + 30, b.y + 30)
        var cmds = view.compositor.commands, touching = []
        for (var k = 0; k < cmds.length; k++) if (cmds[k].indexOf("0xA") >= 0) touching.push(cmds[k])
        compare(touching.length, 1, "move and homing are ONE dispatch (ADR-0002): " + allCommands())
        var c = touching[0]
        verify(c.indexOf("local existed = ") >= 0, c)
        verify(c.indexOf("local existed = ") < c.indexOf("local p = "), "existence is read before the move runs")
        verify(c.indexOf('workspace.move({ workspace = "13", monitor = "HDMI-A-1" })') >= 0, c)
    }
    function test_d_a_drop_in_global_mode_is_unwrapped() {
        start(seedGlobalLayout, null, twoBlocks, "enter", 10)
        var b = boxFor(7); verify(b !== null)
        view.submitDrop("0xA", 7, b.x + 30, b.y + 30)
        verify(allCommands().indexOf("home workspace") < 0, allCommands())
        verify(allCommands().indexOf("workspace.move") < 0, allCommands())
    }

    // ---- Move / Swap ---------------------------------------------------------------------------
    function test_m_move_and_swap_renumber_only_per_monitor() {
        start(seedPerMonitor, "eDP-1", twoBlocks, "enter", 10)
        view.moveWorkspace(1, "HDMI-A-1")
        verify(last().indexOf("workspace.change_id") >= 0 && last().indexOf('["HDMI-A-1"] = 1') >= 0, last())
        verify(last().indexOf("o.workspaces") < 0, "nothing of Omarchy's is called: " + last())
        view.swapWorkspace(1, "HDMI-A-1")
        verify(last().indexOf("swap_monitors") >= 0 && last().indexOf("workspace.change_id") >= 0, last())
        view.close(); wait(50)
        start(seedGlobalLayout, null, twoBlocks, "enter", 10)
        view.moveWorkspace(6, "HDMI-A-1")
        verify(last().indexOf("workspace.move") >= 0 && last().indexOf("change_id") < 0, last())
    }

    // ---- global desktops the first detection misread (review, 2026-11-28) ----------------------
    // Lid shut: only HDMI-A-1 (block 1 by the registry) is connected, showing global 1-10.
    function test_g_a_lone_external_screen_showing_1_to_10_is_global() {
        view = createTemporaryObject(overview, tc)
        view.motion.scale = 0
        hdmi = monitor("HDMI-A-1", 0, 1)
        view.compositor.monitors = { values: [hdmi] }
        view.compositor.focusedMonitor = hdmi
        view.compositor.focusedWorkspace = { id: 1 }
        view.compositor.workspaces = { values: [
            wsRow(1, hdmi, [client("0xA", "alpha", 100)]), wsRow(7, hdmi, [client("0xB", "bravo", 100)]) ] }
        view.testWorkspaces.feed(twoBlocks)
        view.testConfig.workspaces = 10
        view.open(); wait(400); view.compositor.commands = []
        compare(Object.keys(view.blockByMon).length, 0)
        compare(boxIds(), [1,2,3,4,5,6,7,8,9,10])
        keyClick(Qt.Key_2)
        compare(last(), 'hl.dsp.focus({ workspace = "2" })')
    }
    // The maintainer's layout with no window on the second screen's 1-5.
    function test_g_a_global_layout_whose_second_screen_is_empty_is_global() {
        view = createTemporaryObject(overview, tc)
        view.motion.scale = 0
        edp = monitor("eDP-1", 0, 6); hdmi = monitor("HDMI-A-1", 1920, 1)
        view.compositor.monitors = { values: [edp, hdmi] }
        view.compositor.focusedMonitor = hdmi
        view.compositor.focusedWorkspace = { id: 1 }
        view.compositor.workspaces = { values: [
            wsRow(1, hdmi, []), wsRow(6, edp, [client("0xA", "alpha", 100)]), wsRow(7, edp, []) ] }
        view.testWorkspaces.feed(twoBlocks)
        view.testConfig.workspaces = 10
        view.open(); wait(400); view.compositor.commands = []
        compare(Object.keys(view.blockByMon).length, 0)
        compare(boxIds(), [1,2,3,4,5,6,7,8,9,10])
        keyClick(Qt.Key_2)
        compare(last(), 'hl.dsp.focus({ workspace = "2" })')
        var b = null
        for (var i = 0; i < view.boxes.length; i++) if (view.boxes[i].workspaceId === 2) b = view.boxes[i]
        verify(b !== null)
        view.compositor.commands = []
        view.submitDrop("0xA", 2, b.x + 30, b.y + 30)
        verify(allCommands().indexOf("home workspace") < 0, allCommands())
        verify(allCommands().indexOf("workspace.move") < 0, allCommands())
    }
}
