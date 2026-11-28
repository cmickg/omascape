.pragma library

function _index(arr, key) {
    var m = {}
    for (var i = 0; i < arr.length; i++) m[arr[i][key]] = arr[i]
    return m
}

// Monitors that have workspaces, ordered by the lowest REAL workspace id each one holds, so
// the groups read 1..10 top to bottom. Synthetic wells (padWorkspaces) never take part in the
// key — they are the one thing that may differ between two focus states — and a group with
// only synthetic wells falls back to its lowest synthetic id. Fixed regardless of focus and
// screen position: the focused group is marked, not moved.
function _orderedMonitorNames(monitors, workspaces) {
    var real = {}, any = {}
    for (var i = 0; i < workspaces.length; i++) {
        var ws = workspaces[i]; if (ws.id < 0) continue
        var m = ws.monitorName
        if (!(m in any) || ws.id < any[m]) any[m] = ws.id
        if (!ws.synthetic && (!(m in real) || ws.id < real[m])) real[m] = ws.id
    }
    var names = []
    for (var j = 0; j < monitors.length; j++)
        if (monitors[j].name in any) names.push(monitors[j].name)
    function key(n) { return n in real ? real[n] : any[n] }
    names.sort(function (a, b) {
        var ka = key(a), kb = key(b)
        return ka !== kb ? ka - kb : (a < b ? -1 : a > b ? 1 : 0)
    })
    return names
}

function _monLogical(mon) {
    var s = (mon && mon.scale) ? mon.scale : 1
    return { w: mon.width / s, h: mon.height / s }
}

function _usableRect(mon) {
    var l = _monLogical(mon)
    var r = mon.reserved || [0, 0, 0, 0]
    return { x: r[0], y: r[1], w: l.w - r[0] - r[2], h: l.h - r[1] - r[3] }
}

function _tileRect(win, mon, box, P, slot) {
    var R = _usableRect(mon)
    var mmW = box.w - 2 * P.cellInset, mmH = box.h - 2 * P.cellInset   // was P.cellW/P.cellH
    var k = Math.min(mmW / R.w, mmH / R.h)
    var offX = P.cellInset + (mmW - R.w * k) / 2
    var offY = P.cellInset + (mmH - R.h * k) / 2
    var wx, wy, sw, sh
    if (slot) {                                   // caller-decided rect (recovered slot etc.)
        wx = slot.x; wy = slot.y; sw = slot.w; sh = slot.h
    } else {
        // Callers place flagged fullscreen windows via `slot`; the geometry heuristic remains
        // for unflagged windows that happen to span the output.
        var l = _monLogical(mon)
        var isFull = Math.abs(win.ax - mon.x) <= 1 && Math.abs(win.ay - mon.y) <= 1 &&
             Math.abs(win.sw - l.w) <= 1 && Math.abs(win.sh - l.h) <= 1
        if (isFull)
            return { x: box.x + offX, y: box.y + offY, w: R.w * k, h: R.h * k }
        wx = (win.ax - mon.x) - R.x; wy = (win.ay - mon.y) - R.y; sw = win.sw; sh = win.sh
    }
    var cx = Math.max(0, wx), cy = Math.max(0, wy)
    var cR = Math.min(wx + sw, R.w), cB = Math.min(wy + sh, R.h)
    var cw = cR - cx, ch = cB - cy
    if (cw <= 0 || ch <= 0) return null
    var tx = box.x + offX + cx * k, ty = box.y + offY + cy * k
    var tw = Math.max(P.minTileW, cw * k), th = Math.max(P.minTileH, ch * k)
    tx = Math.max(box.x + P.cellInset, Math.min(tx, box.x + box.w - P.cellInset - tw))
    ty = Math.max(box.y + P.cellInset, Math.min(ty, box.y + box.h - P.cellInset - th))
    return { x: tx, y: ty, w: tw, h: th }
}

// Hyprland's `fullscreen` client field is 0 none / 1 maximized / 2 fullscreen; older callers
// passed a boolean, which means fullscreen.
function fullscreenMode(win) {
    var m = win.fullscreen === true ? 2 : (win.fullscreen | 0)
    return Math.max(0, Math.min(2, m))
}

function _uniqSorted(a) {
    a = a.slice().sort(function (p, q) { return p - q })
    var out = []
    for (var i = 0; i < a.length; i++) if (!out.length || a[i] - out[out.length - 1] > 0.5) out.push(a[i])
    return out
}

// Where a fullscreen window sits in the tiled layout, recovered from what the OTHER tiled
// windows leave uncovered: dwindle slots partition the usable rect, and fullscreen hides the
// others without moving them, so the hole is the slot the window returns to. `R` is the usable
// rect and `others` rects in the same coordinates (floating/fullscreen windows excluded by the
// caller). Grid R on every edge; seed on the uncovered cell with the largest MINIMUM side (a gap
// strip only wins that if a gap is as thick as the slot's thinnest cell, which no sane
// configuration reaches, so no gap configuration is needed); grow while whole neighbouring
// columns/rows are uncovered (absorbs adjacent gap padding, never crosses a neighbour); trim the
// outer band thinner than P.slotGapTolerance on each side (cumulative, so thin projected-edge
// cells just inside the slot are not peeled one after another; at most tol px of a slot edge can
// be lost). Null when nothing usable is uncovered.
function recoverSlot(R, others, P) {
    var tol = P.slotGapTolerance || 24
    var xs = [R.x, R.x + R.w], ys = [R.y, R.y + R.h], rects = []
    for (var i = 0; i < others.length; i++) {
        var o = others[i]
        var x0 = Math.max(R.x, o.x), y0 = Math.max(R.y, o.y)
        var x1 = Math.min(R.x + R.w, o.x + o.w), y1 = Math.min(R.y + R.h, o.y + o.h)
        if (x1 <= x0 || y1 <= y0) continue
        rects.push({ x0: x0, y0: y0, x1: x1, y1: y1 })
        xs.push(x0, x1); ys.push(y0, y1)
    }
    xs = _uniqSorted(xs); ys = _uniqSorted(ys)
    var nx = xs.length - 1, ny = ys.length - 1
    var cov = []                                   // cov[ci][cj]: cell centre inside some rect
    var ci, cj
    for (ci = 0; ci < nx; ci++) {
        cov.push([])
        for (cj = 0; cj < ny; cj++) {
            var cx = (xs[ci] + xs[ci + 1]) / 2, cy = (ys[cj] + ys[cj + 1]) / 2, hit = false
            for (var k = 0; k < rects.length && !hit; k++)
                hit = cx > rects[k].x0 && cx < rects[k].x1 && cy > rects[k].y0 && cy < rects[k].y1
            cov[ci].push(hit)
        }
    }
    var si = -1, sj = -1, best = 0
    for (ci = 0; ci < nx; ci++) for (cj = 0; cj < ny; cj++) {
        if (cov[ci][cj]) continue
        var m = Math.min(xs[ci + 1] - xs[ci], ys[cj + 1] - ys[cj])
        if (m > best) { best = m; si = ci; sj = cj }
    }
    if (si < 0) return null
    function colFree(c, ja, jb) { for (var j = ja; j <= jb; j++) if (cov[c][j]) return false; return true }
    function rowFree(r, ia, ib) { for (var i2 = ia; i2 <= ib; i2++) if (cov[i2][r]) return false; return true }
    var i0 = si, i1 = si, j0 = sj, j1 = sj, grew = true
    while (grew) {
        grew = false
        if (i0 > 0 && colFree(i0 - 1, j0, j1)) { i0--; grew = true }
        if (i1 < nx - 1 && colFree(i1 + 1, j0, j1)) { i1++; grew = true }
        if (j0 > 0 && rowFree(j0 - 1, i0, i1)) { j0--; grew = true }
        if (j1 < ny - 1 && rowFree(j1 + 1, i0, i1)) { j1++; grew = true }
    }
    var tx0 = xs[i0];     while (i0 < i1 && xs[i0 + 1] - tx0 < tol) i0++
    var tx1 = xs[i1 + 1]; while (i1 > i0 && tx1 - xs[i1] < tol) i1--
    var ty0 = ys[j0];     while (j0 < j1 && ys[j0 + 1] - ty0 < tol) j0++
    var ty1 = ys[j1 + 1]; while (j1 > j0 && ty1 - ys[j1] < tol) j1--
    var slot = { x: xs[i0], y: ys[j0], w: xs[i1 + 1] - xs[i0], h: ys[j1 + 1] - ys[j0] }
    return Math.min(slot.w, slot.h) <= tol ? null : slot
}

// Pad `workspaces` so ids 1..count all appear, so the 1–0 keys always have a target even when
// Hyprland has not created a workspace (a persistent rule whose monitor is absent, or no rule
// at all). A synthesized well is placed next to its numeric neighbours — on the monitor of the
// nearest lower real workspace, else the nearest higher one — so where it is drawn depends
// only on the real workspace→monitor mapping, never on focus (the layout must not move when
// the overview opens from the other screen). Only when no real workspace exists at all does it
// fall back to the focused monitor. Hyprland decides the actual monitor when the workspace is
// created on jump or drop; the next rebuild then shows the truth. Synthesized entries carry
// `synthetic: true` so ordering can ignore them. `count` <= 0 disables padding. Returns a new
// array; input untouched.
// ---- Omarchy per-monitor workspaces (docs/specs/2026-11-24-workspace-mode-design.md) ----
// Omarchy 4.5+ (default/hypr/monitor-workspaces.lua) gives each monitor a block of SLOTS ids —
// block 0 is 1-10, block 1 is 11-20 — and shows them as 1-10. Hyprland's ids stay global.
// `blockByMon` maps connector -> block for the connected monitors and is the ONE mode switch
// everything below reads: empty or absent means global numbering (see effectiveBlocks).
var SLOTS = 10
function blockOf(id) { return Math.floor((id - 1) / SLOTS) }
function slotOf(id) { return (id - 1) % SLOTS + 1 }
function perMonitor(blockByMon) {
    if (!blockByMon) return false
    for (var k in blockByMon) if (blockByMon.hasOwnProperty(k)) return true
    return false
}
// The connector that owns `id`'s block, or "" when no connected monitor does.
function ownerOf(id, blockByMon) {
    if (!perMonitor(blockByMon) || !(id > 0)) return ""
    var b = blockOf(id)
    for (var k in blockByMon) if (blockByMon.hasOwnProperty(k) && blockByMon[k] === b) return k
    return ""
}

// Omarchy's block registry: one line per monitor ever seen, `block<TAB>connector<TAB>identity`,
// the connector empty while that monitor is unplugged. Returns connector -> block. Strict like
// the Lua that writes it (`^(%d+)\t([^\t]*)\t(.+)$`): parseInt would accept "-1" or "1abc" and
// hand back a block nothing owns. A registry is NOT a mode — the file exists, and names the
// connected monitors, on a machine running global workspaces too (effectiveBlocks).
var BLOCK_LINE_RE = /^(\d+)\t([^\t]*)\t(.+)$/
function parseBlocks(text) {
    var out = {}, lines = String(text === undefined || text === null ? "" : text).split("\n")
    for (var i = 0; i < lines.length; i++) {
        var m = BLOCK_LINE_RE.exec(lines[i].replace(/\r$/, ""))
        if (!m || m[2] === "") continue
        out[m[2]] = parseInt(m[1], 10)
    }
    return out
}

// The blocks omascape acts on, or {} for global numbering. `setting` is the `workspaceMode`
// config key, `blocks` the parsed registry, `connected` a name -> true map of real monitors,
// `signals.global` whether Omarchy (or a toggle plugin) says per-monitor workspaces are off, and
// `workspaces` the compositor's own list ({ id, monitorName, homeless, synthetic }).
//
// Omarchy 4.5.0 has no switch and so nothing to read the mode from; the registry exists either
// way. So "auto" needs every sign to agree, and the compositor has the last two words:
//
//   nothing contradicts — no workspace, EMPTY OR NOT, sits on one registered monitor while its
//     block belongs to ANOTHER connected one. Omarchy's reconcile renumbers such a workspace or
//     sends it home; a global layout pinned by workspace rules (1-5 on the second screen) is
//     made of them. Empty ones count: an empty workspace that exists is one a monitor is showing
//     or a rule keeps, and on a global desktop the screen with no windows is exactly where the
//     only evidence is.
//   something confirms — every registered monitor whose block is not the first has a workspace
//     of its OWN block on it. Reconcile parks each monitor on one; a global desktop has none
//     (ids 11+), which is what tells a lone external screen showing 1-10 with the laptop lid
//     shut — nothing there contradicts — from a per-monitor one. Block 0 needs no proof: with
//     only that monitor connected the two modes are the same numbers.
//
// Both can misread a per-monitor desktop for the moment between a hotplug and Omarchy's
// reconcile, and the first while a full block leaves a guest behind; either way the answer is
// "global", the mode in which omascape does nothing new. "per-monitor" skips the signs, "global"
// skips everything. No registry line for a connected monitor means there is nothing to number
// by, whatever the setting says. A workspace the caller filed under a fallback monitor
// (`homeless`) says nothing about where it is.
function effectiveBlocks(setting, blocks, connected, signals, workspaces) {
    var out = {}, any = false
    if (setting === "global") return out
    for (var name in blocks) {
        if (!blocks.hasOwnProperty(name) || !connected || !connected[name]) continue
        if (!isFinite(blocks[name]) || blocks[name] < 0) continue
        out[name] = blocks[name]; any = true
    }
    if (!any || setting === "per-monitor") return out
    if (signals && signals.global) return {}
    var list = workspaces || [], confirmed = {}
    for (var i = 0; i < list.length; i++) {
        var w = list[i]
        if (!w || !(w.id > 0) || w.synthetic || w.homeless) continue
        if (!out.hasOwnProperty(w.monitorName)) continue
        if (blockOf(w.id) === out[w.monitorName]) { confirmed[w.monitorName] = true; continue }
        if (ownerOf(w.id, out)) return {}
    }
    for (var mon in out)
        if (out.hasOwnProperty(mon) && out[mon] > 0 && !confirmed[mon]) return {}
    return out
}

// A workspace on a monitor that has a block of its own, in some OTHER block: one Omarchy left
// behind because the block was full, or whose own monitor is unplugged. It keeps its global id
// as its label — its slot number would duplicate the label of the host's own workspace.
function isGuest(id, monitorName, blockByMon) {
    if (!perMonitor(blockByMon) || !(id > 0)) return false
    if (!blockByMon.hasOwnProperty(monitorName)) return false
    return blockOf(id) !== blockByMon[monitorName]
}

// What the badge says. The 1-0 keys in global mode; the slot within the block in per-monitor
// mode, except for a guest (above). `guest` is isGuest() for the box's own monitor.
function workspaceLabel(id, blockByMon, guest) {
    if (isScratchpad(id)) return "S"
    if (guest) return String(id)
    var n = (perMonitor(blockByMon) && id > 0) ? slotOf(id) : id
    return n === 10 ? "0" : String(n)
}

// The id the `1` key reaches, minus one. The focused monitor's block start; for a monitor the
// registry does not name yet (just plugged in), the block of the workspace it is showing — the
// stock bar's own fallback — rather than block 0, which is some other screen.
function digitBase(blockByMon, focusedMonitorName, activeWsId) {
    if (!perMonitor(blockByMon)) return 0
    if (blockByMon.hasOwnProperty(focusedMonitorName)) return blockByMon[focusedMonitorName] * SLOTS
    return activeWsId > 0 ? blockOf(activeWsId) * SLOTS : 0
}

function padWorkspaces(workspaces, count, focusedMonitorName, blockByMon) {
    var out = workspaces.slice()
    if (!(count > 0)) return out
    if (perMonitor(blockByMon)) {
        // Every monitor gets its own slots 1..count, in its own block.
        var have = {}
        for (var pi = 0; pi < workspaces.length; pi++) if (workspaces[pi].id > 0) have[workspaces[pi].id] = true
        var n = Math.min(count, SLOTS)
        for (var mon in blockByMon) {
            if (!blockByMon.hasOwnProperty(mon)) continue
            for (var slot = 1; slot <= n; slot++) {
                var pid = blockByMon[mon] * SLOTS + slot
                if (have[pid]) continue
                out.push({ id: pid, monitorName: mon, focused: false, occupied: false, windowCount: 0,
                           synthetic: true })
            }
        }
        return out
    }
    var realIds = []
    var monById = {}
    for (var i = 0; i < workspaces.length; i++) {
        var ws = workspaces[i]; if (ws.id < 0) continue
        monById[ws.id] = ws.monitorName; realIds.push(ws.id)
    }
    realIds.sort(function (a, b) { return a - b })
    function hostFor(id) {
        var lower = -1, higher = -1
        for (var k = 0; k < realIds.length; k++) {
            if (realIds[k] < id) lower = realIds[k]
            else if (higher < 0) { higher = realIds[k]; break }
        }
        if (lower >= 0) return monById[lower]
        if (higher >= 0) return monById[higher]
        return focusedMonitorName
    }
    for (var id = 1; id <= count; id++) {
        if (id in monById) continue
        var host = hostFor(id); if (!host) continue
        out.push({ id: id, monitorName: host, focused: false, occupied: false, windowCount: 0,
                   synthetic: true })
    }
    return out
}

// Row ordinal for every workspace box, taken from the layout's own y values and shared by the
// boxes and by the tiles inside them, so one row of the bar-mode entrance moves as a unit.
//
// Ranks are GLOBAL, not per monitor group: the stagger sweeps down the whole card, and restarting
// the count at each monitor would make the second screen's first row appear before the first
// screen's second.
//
// Exact float equality is safe here and is not an accident to be defended with a tolerance:
// layout() assigns `y: y` from one running accumulator, so every box in a sub-row carries the
// identical value by construction. A tolerance would only hide it if that ever stopped being true.
//
// Contract: Every box in the input gets an entry, so ranks[id] returning undefined means the
// caller passed a workspace id that was not in the input layout. Rank 0 is a legitimate value
// (every layout has a top row), so consumers must NOT write `ranks[id] || 0` — that idiom would
// turn a miss into a silent "animate as the top row", hiding a broken invariant. The single
// fail-safe for a non-finite rank lives in rowPhase, not at each call site. Every tile's
// workspace id is in ranks by construction: layout() paths at 301/339 produce boxes, and
// tiles are born only from boxes (line 397: `if (!wbox) continue`).
function rowRanks(boxes) {
    if (!boxes || !boxes.length) return { ranks: {}, rowCount: 0 }
    var ys = [], i, v
    for (i = 0; i < boxes.length; i++) {
        v = Number(boxes[i].y)
        if (isFinite(v) && ys.indexOf(v) < 0) ys.push(v)
    }
    ys.sort(function (a, b) { return a - b })
    var ranks = {}
    for (i = 0; i < boxes.length; i++) {
        v = Number(boxes[i].y)
        // A non-finite y ranks first rather than yielding undefined: the entrance must never be
        // handed a rank it cannot turn into a phase, which would leave that box invisible.
        ranks[boxes[i].workspaceId] = isFinite(v) ? ys.indexOf(v) : 0
    }
    return { ranks: ranks, rowCount: ys.length }
}

// How far into its own arrival row `rank` is, given one 0..1 progress shared by every row.
//
// Each row's ramp occupies ROW_SPAN of the timeline and the starts are spread across what is
// left, so the LAST row finishes exactly at 1 by construction. Adding rows therefore tightens
// the stagger rather than lengthening the entrance -- a three-monitor layout must not take
// noticeably longer to appear than a one-monitor layout.
// ROW_SPAN = 0.6: Each row's own motion occupies 60% of the timeline, leaving 40% for row starts.
// Higher values overlap rows and soften the stagger until it stops reading as a stagger; lower
// values make each row snap in and exaggerate it. 0.6 keeps the stagger legible while preserving
// smooth per-row motion. This is a tuned value and open to adjustment as needed.
var ROW_SPAN = 0.6
function rowPhase(progress, rank, rowCount) {
    var p = Number(progress)
    // Non-finite inputs must never return 0, or a NaN reaching a delegate's opacity would leave
    // the grid invisible while the card still holds keyboard focus — the worst outcome available.
    // Non-finite progress returns full opacity (1); non-finite rank degrades to rank 0; non-finite
    // rowCount returns progress unchanged (no stagger). Each path yields something visible.
    if (!isFinite(p)) return 1
    if (p <= 0) return 0
    if (p >= 1) return 1
    var n = Math.round(Number(rowCount))
    if (!isFinite(n) || n < 2) return p          // one row (or nonsense) means no stagger
    var k = Math.round(Number(rank))
    if (!isFinite(k)) k = 0
    k = Math.max(0, Math.min(n - 1, k))
    var t = (p - k * ((1 - ROW_SPAN) / (n - 1))) / ROW_SPAN
    return t <= 0 ? 0 : (t >= 1 ? 1 : t)
}

// The grid's per-window placement for ONE workspace, factored out of `layout` so the peek's
// mini-map (peekTiles) runs the identical code at a different box size. `wins` are that
// workspace's windows, `mon` its monitor, `box` the rect to place them in — a grid cell for the
// grid, a peek-sized rect for the peek. Returns the tile rows, `null` results dropped.
//
// Slot recovery is deliberately box-INDEPENDENT: it measures in usable-rect-local coordinates off
// the real monitor, never off `box`, so the same slot is recovered at cell size and at peek size
// and only the final _tileRect mapping differs. That is what makes peek/grid parity a property of
// the code rather than of a test.
//
// Preconditions the caller owns, not this function: every window in `wins` belongs to the SAME
// workspace (`others` is built from all of `wins` with no workspace filter of its own), and none
// of them is on a lock placeholder workspace — a placeholder shows no tile and takes no capture
// (spec: Rendering). `layout` enforces the placeholder rule itself, with its own
// `gbox.placeholder` filter in the grouping pass below; `buildInput` (Overview.qml) independently
// excludes a placeholder workspace's windows from `input.windows` further upstream, before
// `layout` ever sees them. A caller with its own window list — the peek's mini-map — has no
// `layout`-side filter to lean on, so it is standing on the `buildInput` guarantee alone; keep
// that in mind before handing this function a window list built some other way. `mon` missing is
// handled here directly (see the guard below) since a placeholder box's monitor can be absent.
function _placeWindows(wins, mon, box, P) {
    if (!mon) return []   // no usable monitor to place against — degrade rather than throw in _usableRect
    // Tiled windows that are not fullscreen or maximized, in usable-rect-local coords: what a
    // fullscreen window's slot is recovered from (see recoverSlot).
    var R = _usableRect(mon), others = []
    for (var pi = 0; pi < wins.length; pi++) {
        var pw = wins[pi]
        if (pw.floating || fullscreenMode(pw)) continue
        others.push({ x: (pw.ax - mon.x) - R.x, y: (pw.ay - mon.y) - R.y, w: pw.sw, h: pw.sh })
    }
    var out = []
    for (var wi = 0; wi < wins.length; wi++) {
        var win = wins[wi]
        var mode = fullscreenMode(win), layer = win.floating ? 2 : 1, slot = null
        if (mode) {
            var whole = { x: 0, y: 0, w: R.w, h: R.h }
            if (win.floating) {
                slot = { x: R.w * 0.2, y: R.h * 0.2, w: R.w * 0.6, h: R.h * 0.6 }   // no slot exists
            } else {
                slot = others.length ? recoverSlot(whole, others, P) : whole
                if (!slot) { slot = whole; layer = 0 }                              // ambiguous → backdrop
            }
        }
        var t = _tileRect(win, mon, box, P, slot)
        if (t) {
            t.address = win.address; t.workspaceId = win.workspaceId
            t.layer = layer; t.fullscreen = mode
            out.push(t)
        }
    }
    return out
}

// The peek's workspace mini-map (docs/specs/2026-09-18-peek-design.md, "Workspace target"): the
// SAME placement the grid runs, at peek size. `wins` are one workspace's windows and `mon` its
// monitor; the box is the peek rect at the origin, so the returned rows are box-local and the
// view positions them by parenting alone.
function peekTiles(wins, mon, boxW, boxH, P) {
    // `!wins` guards an unbound QML property, which arrives as `undefined` and would throw on
    // `.length` inside _placeWindows. An empty (but defined) array is not guarded here — it is
    // legal input, and _placeWindows already returns [] for it on its own; short-circuiting it
    // here too would mask any non-array handed in by a QML wiring bug as a silently blank
    // mini-map instead of an error.
    if (!wins || !mon) return []
    return _placeWindows(wins, mon, { x: 0, y: 0, w: boxW, h: boxH }, P)
}

// Fit `srcW x srcH` inside `boxW x boxH` preserving aspect — never stretch, never upscale past
// the box (spec: "60% is a box, not a stretch"). A degenerate source (the monitorless "?"
// placeholder reports 0x0) yields 0x0 rather than NaN, which a Rectangle paints as nothing at
// all instead of collapsing the layer's whole geometry. The box itself gets the same guard: a
// NaN box (seen from a binding that has not settled yet) must not leak into `w`/`h` either.
function peekFit(srcW, srcH, boxW, boxH) {
    if (!(srcW > 0) || !(srcH > 0)) return { w: 0, h: 0 }
    if (!(boxW > 0) || !(boxH > 0)) return { w: 0, h: 0 }
    var k = Math.min(boxW / srcW, boxH / srcH)
    return { w: srcW * k, h: srcH * k }
}

// Breathing room between the picker and the screen edge, both axes. A FRACTION, because the two
// absolute constants this replaces (`availCanvasW`'s `- 16` and the card's `- 16` / `- 64`) were
// sized for a ~1600-logical card: at 1920 logical — a 4K panel at 2x, and the commonest laptop
// logical width there is — they left the grid 10 px from the edge. Floored so a genuinely narrow
// screen keeps today's behaviour rather than losing its margin altogether. Guarded like every
// other layout input: a NaN here would reach the card as a zero-size Rectangle, i.e. an invisible
// overlay that still holds keyboard focus.
function screenMargin(px) {
    var n = Number(px)
    if (!isFinite(n) || n <= 0) return 16
    return Math.round(Math.max(16, n * 0.05))
}

function layout(input) {
    var P = input.params
    var monByName = _index(input.monitors, "name")
    var order = _orderedMonitorNames(input.monitors, input.workspaces)

    // With more than one monitor group each group gets a chip band (headerH) and an inset
    // (groupInset) so a backdrop can be drawn around it inside the canvas; a single group
    // gets neither, keeping the one-monitor picture flush.
    var multi = order.length > 1
    var headerH = multi ? P.headerH : 0
    var inset = multi ? (P.groupInset || 0) : 0

    // adaptive cell size — maxCols is a CAP, not a floor
    //
    // Two spacing models (docs/specs/2026-09-20-proportional-spacing-design.md). With a valid
    // `gapRatio` the gap is that fraction of the cell width, both edges of the canvas carry one
    // gap, and the cell takes what is left. Without one — absent, non-numeric, zero, negative
    // or infinite — the pixel `cellSpacing` / `rowSpacing` apply and the edges are 0: exactly
    // the geometry that existed before the ratio did, so every fixture written against it
    // still holds. `typeof` and not Number(): a numeric string must not switch the mode on.
    var ratio = P.gapRatio
    var proportional = typeof ratio === "number" && isFinite(ratio) && ratio > 0
    // The gap the narrowest legal cell would get — the one the column count is decided with.
    var gapMin = proportional ? Math.round(P.minCellW * ratio) : P.cellSpacing
    var edges = proportional ? 2 : 0                       // outer gaps a row carries
    // safe default when availW is missing/invalid: maxCols cells at minCellW with every gap
    // the row carries included — the (maxCols-1) between them plus the outer ones — so cols
    // resolves to maxCols and cw clamps to exactly minCellW: finite, valid geometry instead
    // of NaN.
    var availW = (typeof input.availW === "number" && input.availW > 0)
        ? input.availW - 2 * inset
        : (P.maxCols * P.minCellW + (P.maxCols - 1 + edges) * gapMin)
    // The most columns of minimum cells that fit, outer gaps included: the largest n with
    // n * minCellW + (n - 1 + edges) * gapMin <= availW.
    var cols = Math.max(1, Math.min(P.maxCols,
        Math.floor((availW - (edges - 1) * gapMin) / (P.minCellW + gapMin))))
    var cw, gap
    if (proportional) {
        // A row of n cells at width w is w * (n + (n+1) * ratio) wide.
        cw = Math.max(P.minCellW, Math.min(P.maxCellW,
            Math.floor(availW / (cols + (cols + 1) * ratio))))
        gap = Math.round(cw * ratio)
        // Fit to whole pixels. The real-valued estimate can overshoot availW by up to
        // (cols+1)/2 px from the gap's rounding, and one step of cw removes at least cols px,
        // so this runs at most once (the spec swept every width 162..8000). minCellW binding
        // is the only way a row is ever wider than availW — the pixel model overflows there
        // too, and the Flickable scrolls it.
        while (cols * cw + (cols + 1) * gap > availW && cw > P.minCellW) {
            cw -= 1
            gap = Math.round(cw * ratio)
        }
    } else {
        gap = gapMin
        cw = Math.max(P.minCellW, Math.min(P.maxCellW,
            Math.floor((availW - (cols - 1) * gap) / cols)))
    }
    // What the canvas carries on each side, and the spacing between rows of cells: the gap
    // itself in ratio mode, the old constants otherwise.
    var edge = proportional ? gap : 0
    var rowGap = proportional ? gap : P.rowSpacing
    // Cell height follows each group's own monitor (see the group loop), so the picture is
    // identical whichever screen has focus; `cell.h` reports the focused monitor's for reference.
    // A monitor whose logical size is not positive is not a screen to draw at scale: Quickshell
    // hands the plugin a placeholder monitor (every field zeroed) for a workspace Hyprland
    // reports on no monitor at all, and 0/0 is NaN. Falling back to the default aspect the same
    // way a missing monitor does keeps the whole layout finite, in the spirit of availW's own
    // guard above — a NaN here reaches every box, the canvas and the card, and a card with a NaN
    // height paints nothing at all (found on a real desktop, 2026-09-18). The view drops those
    // placeholders before they ever get here (Overview.buildInput); this is the floor under it.
    function cellHeightFor(mon) {
        var l = mon ? _monLogical(mon) : null
        var aspect = (l && l.w > 0 && l.h > 0) ? l.w / l.h : (16 / 10)
        return Math.round(cw / aspect)
    }
    var ch = cellHeightFor(monByName[input.focusedMonitorName])

    var wsByMon = {}
    for (var i = 0; i < input.workspaces.length; i++) {
        var ws = input.workspaces[i]; if (ws.id < 0) continue
        ;(wsByMon[ws.monitorName] = wsByMon[ws.monitorName] || []).push(ws)
    }
    for (var mn in wsByMon) wsByMon[mn].sort(function (a, b) { return a.id - b.id })

    // Groups carry their full bounds (x, y, w, h) — the inset, chip band and rows — so the
    // view can draw a backdrop behind the focused monitor's group.
    var boxes = [], boxByWs = {}, groups = [], y = 0, canvasW = 0
    for (var r = 0; r < order.length; r++) {
        var name = order[r], wss = wsByMon[name] || []
        if (!wss.length) continue
        var focusedGroup = name === input.focusedMonitorName
        var gch = cellHeightFor(monByName[name])
        var group = { monitorName: name, special: "", x: edge, y: y, w: 0, h: 0, inset: inset, headerH: headerH,
                      focused: focusedGroup }
        groups.push(group)
        y += inset + headerH
        var groupW = 0
        for (var s = 0; s < wss.length; s += cols) {
            var chunk = wss.slice(s, s + cols)
            for (var c = 0; c < chunk.length; c++) {
                var box = { workspaceId: chunk[c].id, monitorName: name, monFocused: focusedGroup,
                            special: "", x: edge + inset + c * (cw + gap), y: y, w: cw, h: gch,
                            focused: !!chunk[c].focused, occupied: !!chunk[c].occupied,
                            // How many windows the workspace holds, not merely whether it holds
                            // any: Close all needs more than one (see workspaceMenuRows).
                            windowCount: chunk[c].windowCount | 0,
                            armed: !!chunk[c].armed, placeholder: !!chunk[c].placeholder,
                            // Menu eligibility (docs/specs/2026-09-15-actions-design.md): Move and
                            // Swap need a workspace the compositor actually has, and Swap needs it
                            // to be the one its monitor is showing.
                            synthetic: !!chunk[c].synthetic, active: !!chunk[c].active }
                boxes.push(box); boxByWs[box.workspaceId] = box
            }
            var rowW = chunk.length * cw + (chunk.length - 1) * gap
            if (rowW > groupW) groupW = rowW
            y += gch
            if (s + cols < wss.length) y += rowGap               // between sub-rows of one group
        }
        y += inset
        group.w = groupW + 2 * inset; group.h = y - group.y
        if (group.w > canvasW) canvasW = group.w
        if (r < order.length - 1) y += rowGap                    // between monitor groups
    }

    // Trailing scratchpad group (a special workspace shown on demand): its own header band —
    // always, even when the monitor groups have none — and one cell, below every monitor group.
    // The monitor loop above skips negative ids, so the scratchpad never lands in a monitor row.
    // Exactly one scratchpad group can exist, so this loop stops at the first match: a special
    // record with a non-negative id (never legitimately the scratchpad) must not produce a
    // second box for the same id.
    for (var si = 0; si < input.workspaces.length; si++) {
        var sws = input.workspaces[si]; if (!sws.special || !isScratchpad(sws.id)) continue
        if (groups.length) y += rowGap
        var sgroup = { monitorName: sws.monitorName, special: sws.special, x: edge, y: y, w: 0, h: 0,
                       inset: inset, headerH: P.headerH, focused: false }
        groups.push(sgroup)
        y += inset + P.headerH
        // The row spans the canvas and the single cell sits centred in it (a left-aligned lone
        // cell under a full-width grid read as misplaced in use).
        var rowW = Math.max(canvasW, cw + 2 * inset)
        var sbox = { workspaceId: sws.id, monitorName: sws.monitorName, monFocused: false,
                     special: sws.special, x: edge + inset + Math.round((rowW - 2 * inset - cw) / 2), y: y, w: cw,
                     h: cellHeightFor(monByName[sws.monitorName]),
                     focused: !!sws.focused, occupied: !!sws.occupied,
                     windowCount: sws.windowCount | 0,
                     armed: !!sws.armed, placeholder: !!sws.placeholder,
                     // A special workspace is never a monitor's `activeWorkspace` (it is reported
                     // separately as `specialWorkspace`), and it is never a pad slot.
                     synthetic: false, active: false }
        boxes.push(sbox); boxByWs[sbox.workspaceId] = sbox
        y += sbox.h + inset
        sgroup.w = rowW; sgroup.h = y - sgroup.y
        if (sgroup.w > canvasW) canvasW = sgroup.w
        break
    }

    // Windows grouped by workspace, skipping any whose box is missing or a lock placeholder
    // (a placeholder shows no tile and takes no capture — spec: Rendering).
    var winsByWs = {}
    for (var gi = 0; gi < input.windows.length; gi++) {
        var gw = input.windows[gi], gbox = boxByWs[gw.workspaceId]
        if (!gbox || gbox.placeholder) continue
        if (!monByName[gbox.monitorName]) continue
        ;(winsByWs[gw.workspaceId] = winsByWs[gw.workspaceId] || []).push(gw)
    }
    var tiles = []
    for (var wsk in winsByWs) {
        var kbox = boxByWs[wsk]
        tiles = tiles.concat(_placeWindows(winsByWs[wsk], monByName[kbox.monitorName], kbox, P))
    }
    return { canvasSize: { w: canvasW + 2 * edge, h: y }, boxes: boxes, tiles: tiles,
             groups: groups, cell: { w: cw, h: ch, cols: cols } }
}

// Reverse of _tileRect's placement: map a dragged tile's canvas top-left back to the window's
// real global logical top-left, so a floating window can be repositioned to where it was
// dropped inside its own workspace cell. Tiled placement re-tiles at a cursor point instead
// (see tiledInsertLua).
function dropToWindowPos(tileX, tileY, box, mon, P, win) {
    var R = _usableRect(mon)
    var mmW = box.w - 2 * P.cellInset, mmH = box.h - 2 * P.cellInset
    var k = Math.min(mmW / R.w, mmH / R.h)
    var offX = P.cellInset + (mmW - R.w * k) / 2
    var offY = P.cellInset + (mmH - R.h * k) / 2
    var rx = (tileX - box.x - offX) / k
    var ry = (tileY - box.y - offY) / k
    // Include the window's extent so a drop near the edge stays fully visible.
    // Without an extent retain the original point-clamping API for callers.
    var l = _monLogical(mon)
    var minX = mon.x + (win ? R.x : 0), minY = mon.y + (win ? R.y : 0)
    var maxX = win ? Math.max(minX, mon.x + R.x + R.w - win.sw) : mon.x + l.w
    var maxY = win ? Math.max(minY, mon.y + R.y + R.h - win.sh) : mon.y + l.h
    var x = Math.round(Math.max(minX, Math.min(mon.x + R.x + rx, maxX)))
    var y = Math.round(Math.max(minY, Math.min(mon.y + R.y + ry, maxY)))
    // The typed dispatcher reserves -1 for "preserve this axis".
    return { x: x === -1 ? -2 : x, y: y === -1 ? -2 : y }
}

// ---- tiled drop: mirror Hyprland's native drag-and-drop placement ----
//
// A native tiled drop is a re-tile at the cursor: dwindle inserts the window as a new split of
// the node under (or closest to) the cursor, choosing the side by dwindle's smart-split rule —
// the slope of (cursor - node centre) against the node's aspect ratio picks left/right for
// shallow angles and top/bottom for steep ones (DwindleAlgorithm::addTarget, 0.56).

// Side of `rect` a point lands on under that rule: "left" | "right" | "top" | "bottom".
// Division by zero follows IEEE like the C++ (±Infinity → vertical; NaN at the exact centre →
// "top"), so the preview agrees with what the compositor will do.
function dropSide(rect, px, py) {
    var dx = px - (rect.x + rect.w / 2), dy = py - (rect.y + rect.h / 2)
    if (Math.abs(dy / dx) < rect.h / rect.w) return dx > 0 ? "right" : "left"
    return dy > 0 ? "bottom" : "top"
}

// Squared distance from a point to a rect (0 inside) — used to pick the closest tiled tile
// when a drop lands in a gap, matching dwindle's getClosestNode fallback.
function rectDistanceSq(rect, px, py) {
    var dx = Math.max(rect.x - px, 0, px - (rect.x + rect.w))
    var dy = Math.max(rect.y - py, 0, py - (rect.y + rect.h))
    return dx * dx + dy * dy
}

// Where a tiled drop centred at (cx, cy) inside a workspace box would insert, shared by the
// drag preview and the release so they can never disagree. `candidates` are the canvas rects
// ({x, y, w, h, address}) of the tiled windows that can anchor the insert, in stacking order
// (later wins a tie); `own` is the dragged tile's own rect when the drop is inside its own
// workspace (`sameWorkspace`), or null. Returns { anchor, side } — anchor "" when the target
// workspace has nothing tiled and the window simply fills it — or null when nothing should
// happen: a drop back onto the window's own slot, or a lone tiled window dropped inside its
// own workspace.
function tiledDropPlan(candidates, sameWorkspace, own, cx, cy) {
    if (own && cx >= own.x && cx <= own.x + own.w && cy >= own.y && cy <= own.y + own.h) return null
    var best = null, bestD = Infinity
    for (var i = candidates.length - 1; i >= 0; i--) {
        var d = rectDistanceSq(candidates[i], cx, cy)
        if (d < bestD) { bestD = d; best = candidates[i] }
    }
    if (!best) return sameWorkspace ? null : { anchor: "", side: "" }
    return { anchor: best.address, side: dropSide(best, cx, cy) }
}

// Lua statement defining `run(d)`: dispatch `d` and raise when the compositor reports failure.
// hl.dispatch never raises (Hyprland 0.56.2, LuaBindingsToplevel.cpp hlDispatch): a failed
// dispatcher — even one that hit a Lua error internally — comes back as { ok = false,
// error = "..." }. Raising inside our pcall turns that into the failure path: the sequence
// stops, the guarded cleanup runs, and reportLua names the failed step.
function dispatchGuardLua() {
    return 'local function run(d) local r = hl.dispatch(d) if r and r.ok == false then error(tostring(r.error), 0) end return r end'
}

// Lua statements that report a failure captured as `ok, err` (from pcall) for the operation
// `what`: to the compositor log (Hyprland rebinds `print` to its log with a [Lua] prefix) and
// as an on-screen notification (guarded: hl.notification is missing on older Hyprland). Errors
// inside our own pcall are otherwise invisible — the compositor only logs uncaught ones.
// Returns newline-separated statements; the outermost chunk builder must flatten to one line.
function reportLua(what) {
    return (
        'if not ok then\n' +
        '  local msg = "omascape: ' + what + ' failed: " .. tostring(err)\n' +
        '  print(msg)\n' +
        '  pcall(function() hl.notification.create({ text = msg, duration = 4000, icon = "error" }) end)\n' +
        'end'
    )
}

// One atomic Lua chunk (Hyprland Lua-config mode evaluates `dispatch` payloads as
// `hl.dispatch(<payload>)`, and accepts a function) that replays a native tiled drop:
//   strip the target workspace's fullscreen window (and the dragged window's own fullscreen,
//   if any) so every window is measured in its tiled slot → float the window (detaches it from
//   the tree) → move it silently to the target workspace if needed → warp the cursor onto the
//   anchor's `side` edge → un-float (re-tiles at the cursor) → re-apply the fullscreen modes
//   stripped above → restore focus (only if the dispatcher moved it) and the cursor.
// Detaching the window re-lays out the target workspace, so the cursor point is computed from
// the anchor's geometry AFTER the float, not from the overview's pre-drop layout: the edge
// midpoint of the requested side (inset so the hit test resolves to the anchor), which under
// dwindle's smart-split slope rule always picks that side. `placement` is { anchor, side, x, y }:
// anchor is the window address to split (or "" when the workspace has nothing tiled) and x/y
// the global fallback point used when there is no anchor to measure.
// While it runs, smart_split is forced on so the side follows the cursor regardless of the
// user's force_split, and use_active_for_splits is turned off on the focused monitor's active
// workspace so the anchor is the window under the cursor rather than the focused window.
// Hidden workspaces keep use_active on: there dwindle already falls back to the closest node
// by geometry. Everything runs inside the compositor before the next frame, so nothing flashes.
// Both are tuned only when both read back non-nil, because the override is only as safe as its
// undo: `{ smart_split = nil }` is an EMPTY table in Lua, so a restore built from an unreadable
// read is a no-op that leaves the user's dwindle settings rewritten globally — silently, and
// past the life of the overview. Unreadable means the insert runs untuned, which costs only the
// guaranteed side.
// The risky steps run in a pcall; the un-float, both fullscreen re-applies and the config
// restore are separate guarded steps that re-read state, so a throw never leaves the window
// floating, the config changed, or the cursor where the placement warp put it, and the error is
// reported (log + notification). Layouts other than dwindle get a plain silent move: the
// cursor-based insert is dwindle behaviour.
function tiledInsertLua(addr, targetWs, placement) {
    var ws = String(parseInt(targetWs, 10))
    var gx = Math.round(placement.x), gy = Math.round(placement.y)
    var side = { left: 1, right: 1, top: 1, bottom: 1 }[placement.side] ? placement.side : ""
    var anchorSel = placement.anchor ? '"address:' + placement.anchor + '"' : 'nil'
    // Built readable, then flattened to one line: the IPC request is a single line.
    return (
        'function()\n' +
        '  local sel = "address:' + addr + '"\n' +
        '  local w = hl.get_window(sel)\n' +
        '  if not w or w.floating then return end\n' +
        '  local anchorSel = ' + anchorSel + '\n' +
        '  ' + captureFocusLua() + '\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local same = w.workspace ~= nil and w.workspace.id == ' + ws + '\n' +
        '  local layout = hl.get_config("general.layout")\n' +
        '  if layout ~= nil and layout ~= "dwindle" then\n' +
        '    local ok, err = pcall(function()\n' +
        '      if not same then run(hl.dsp.window.move({ workspace = "' + ws + '", follow = false, window = sel })) end\n' +
        '    end)\n' +
        '    ' + reportLua('tiled insert') + '\n' +
        '    ' + restoreFocusLua('prevW', 'prevWs', 'cur') + '\n' +
        '    return\n' +
        '  end\n' +
        '  local smart = hl.get_config("dwindle.smart_split")\n' +
        '  local useActive = hl.get_config("dwindle.use_active_for_splits")\n' +
        // Only tune what we can put back. A nil read is not restorable: Lua drops nil-valued keys
        // from a table constructor, so a restore built from one is `hl.config({ dwindle = {} })` —
        // a silent no-op leaving smart_split on and use_active_for_splits off for every window the
        // user opens afterwards, until their next config reload. The insert itself does not need
        // the override; without it the side just follows the user's own force_split.
        '  local tune = smart ~= nil and useActive ~= nil\n' +
        '  local aws = hl.get_active_workspace()\n' +
        '  local onActive = aws ~= nil and aws.id == ' + ws + '\n' +
        // Fullscreen bookkeeping. The target workspace's fullscreen window is stripped so every
        // window there (the anchor included) is measured in its tiled slot, and re-applied
        // afterwards; the dragged window's own mode is kept only for a same-workspace re-tile.
        '  local tws = hl.get_workspace("' + ws + '")\n' +
        '  local fsWin = tws and tws.fullscreen_window or nil\n' +
        '  local fa = fsWin and tostring(fsWin.address or "") or ""\n' +
        '  if fa ~= "" and fa:sub(1, 2) ~= "0x" then fa = "0x" .. fa end\n' +
        '  local fsSel = fa ~= "" and ("address:" .. fa) or nil\n' +
        '  local fsMode = fsWin and tws.fullscreen_mode or 0\n' +
        '  local ownMode = same and w.fullscreen or 0\n' +
        '  if tune then hl.config({ dwindle = { smart_split = true, use_active_for_splits = not onActive } }) end\n' +
        '  local ok, err = pcall(function()\n' +
        '    if fsSel then ' + fullscreenBodyLua('fsSel', '0') + ' end\n' +
        '    ' + fullscreenBodyLua('sel', '0') + '\n' +
        '    run(hl.dsp.window.float({ window = sel, action = "toggle" }))\n' +
        '    if not same then\n' +
        '      run(hl.dsp.window.move({ workspace = "' + ws + '", follow = false, window = sel }))\n' +
        '    end\n' +
        '    local x, y = ' + gx + ', ' + gy + '\n' +
        '    local a = anchorSel and hl.get_window(anchorSel) or nil\n' +
        '    if a and a.at and a.size then\n' +
        '      local inset = 2\n' +
        '      x, y = a.at.x + a.size.x / 2, a.at.y + a.size.y / 2\n' +
        '      if "' + side + '" == "left" then x = a.at.x + inset\n' +
        '      elseif "' + side + '" == "right" then x = a.at.x + a.size.x - 1 - inset\n' +
        '      elseif "' + side + '" == "top" then y = a.at.y + inset\n' +
        '      elseif "' + side + '" == "bottom" then y = a.at.y + a.size.y - 1 - inset end\n' +
        '    end\n' +
        '    run(hl.dsp.cursor.move({ x = math.floor(x + 0.5), y = math.floor(y + 0.5) }))\n' +
        '  end)\n' +
        // Cleanup. On success the un-float IS the re-tile (at the cursor). Each step re-reads
        // state and is guarded on its own, so a failure above — or in an earlier cleanup step —
        // never leaves the window floating, the workspace un-fullscreened, or the config changed.
        // The window was tiled on entry, so any floating state here is ours to undo. A failing
        // cleanup step folds into ok/err so it is reported too (the first error wins).
        '  local function step(f) local g, e = pcall(f) if not g then ok, err = false, err or e end end\n' +
        '  step(function() local fw = hl.get_window(sel); if fw and fw.floating then run(hl.dsp.window.float({ window = sel, action = "toggle" })) end end)\n' +
        '  step(function() if fsSel and fsSel ~= sel then ' + fullscreenBodyLua('fsSel', 'fsMode') + ' end end)\n' +
        '  step(function() if ownMode ~= 0 then ' + fullscreenBodyLua('sel', 'ownMode') + ' end end)\n' +
        '  step(function() if tune then hl.config({ dwindle = { smart_split = smart, use_active_for_splits = useActive } }) end end)\n' +
        '  ' + reportLua('tiled insert') + '\n' +
        '  ' + restoreFocusLua('prevW', 'prevWs', 'cur') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// ---- fullscreen ----
//
// Lua statements that leave the window selected by the Lua expression `sel` (e.g. '"address:0x1"'
// or a local name) in fullscreen mode `modeExpr` (a Lua expression: 0 off, 1 maximized,
// 2 fullscreen). Re-reads the window and toggles only when its mode differs, so the statements
// are idempotent and a stale request is harmless. Hyprland's toggle turns fullscreen OFF when
// asked for the mode the window already has and SWITCHES modes otherwise, so when turning off the
// name is taken from the window's current mode.
// Returns newline-separated statements; the outermost chunk builder must flatten to one line.
function fullscreenBodyLua(sel, modeExpr) {
    return (
        'do local fw, fm = hl.get_window(' + sel + '), ' + modeExpr + '\n' +
        '  if fw and fm and fw.fullscreen ~= fm then\n' +
        '    local name = (fm == 1 or (fm == 0 and fw.fullscreen == 1)) and "maximized" or "fullscreen"\n' +
        '    run(hl.dsp.window.fullscreen({ window = ' + sel + ', mode = name, action = "toggle" }))\n' +
        '  end\n' +
        'end'
    )
}

// Lua statements that move the cursor back to `curExpr` (an HL.Vec2 or nil). Split out of
// restoreFocusLua because the workspace chunks restore the cursor but deliberately NOT focus.
function restoreCursorLua(curExpr) {
    return 'if ' + curExpr + ' then hl.dispatch(hl.dsp.cursor.move({ x = ' + curExpr + '.x, y = ' + curExpr + '.y })) end'
}

// The state restoreFocusLua needs, read BEFORE the chunk changes anything: the active window,
// the id of the workspace it was on (a number, copied out of the snapshot — never the table,
// which is no use once the window has moved), and the cursor. One helper so every chunk captures
// the same three things in the same order.
// Returns newline-separated statements; the outermost chunk builder must flatten to one line.
function captureFocusLua() {
    return (
        'local prevW, cur = hl.get_active_window(), hl.get_cursor_pos()\n' +
        'local prevWs = prevW and prevW.workspace and prevW.workspace.id or nil'
    )
}

// Lua statements that re-focus the window `prevExpr` (an HL.Window or nil, read before the
// change) when the active window is no longer it, then move the cursor back to `curExpr`
// (an HL.Vec2 or nil). The probe (tests/integration/probe-fullscreen.sh) showed the fullscreen
// dispatcher can drop focus to nil, and focusing warps the cursor, so every chunk that touches
// fullscreen ends with this. Addresses from Lua may lack the 0x prefix hyprctl uses.
//
// ✎ Never a window this chunk has MOVED (found on the nested rig, 2026-09-18). Focusing carries
// the workspace: `hl.dsp.focus` on a window that now lives elsewhere switches the compositor to
// that workspace — probed step by step through a tiled insert, it is the only step of the chunk
// that moves it. So dragging the focused window onto a workspace nothing is showing restored
// focus to it and took the whole desktop along, the one thing `follow = false` promises not to
// do. `prevWsExpr` is the workspace id that window was on when the chunk started (captureFocusLua):
// unchanged, focus is restored as before; changed, there is nothing to restore — the compositor
// already handed focus to another window on the workspace the user is still looking at.
// Returns newline-separated statements; the outermost chunk builder must flatten to one line.
function restoreFocusLua(prevExpr, prevWsExpr, curExpr) {
    return (
        'do local nowW = hl.get_active_window()\n' +
        '  if ' + prevExpr + ' and (not nowW or nowW.address ~= ' + prevExpr + '.address) then\n' +
        '    local a = tostring(' + prevExpr + '.address)\n' +
        '    if a:sub(1, 2) ~= "0x" then a = "0x" .. a end\n' +
        '    local pw = hl.get_window("address:" .. a)\n' +
        '    local stayed = pw ~= nil and (' + prevWsExpr + ' == nil or\n' +
        '      (pw.workspace ~= nil and pw.workspace.id == ' + prevWsExpr + '))\n' +
        '    if stayed then hl.dispatch(hl.dsp.focus({ window = "address:" .. a })) end\n' +
        '  end\n' +
        '  ' + restoreCursorLua(curExpr) + '\n' +
        'end'
    )
}

// One atomic chunk that puts `addr` in floating state `floating` (a boolean). An explicit state,
// never a toggle: a menu row rendered from a snapshot the compositor has since changed must be a
// no-op, not the opposite of its label. Hyprland maps action "on"/"off" to ENABLE/DISABLE
// (parseToggleStr) and Actions::floatWindow returns early when the state already matches, so the
// guard here is belt and braces — but it also keeps the dispatch count assertable in tests.
// Focus and cursor are restored: the float raises the window and relayouts its workspace, which
// moves focus (verified in Actions::floatWindow, 0.56.2). The dispatch itself runs inside the
// inner pcall, but restoreFocusLua is called OUTSIDE it (after `reportLua`), so focus and the
// cursor still land back where they were even if the dispatcher throws — parity with
// tiledInsertLua's pcall-wrapped re-tile step and the old unfullscreenLua this replaces.
function setFloatLua(addr, floating) {
    var want = floating ? 'true' : 'false'
    return (
        'function()\n' +
        '  local sel = "address:' + addr + '"\n' +
        '  ' + captureFocusLua() + '\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local ok, err = pcall(function()\n' +
        '    local w = hl.get_window(sel)\n' +
        '    if not w then error("window is gone", 0) end\n' +
        '    if (w.floating == true) ~= ' + want + ' then\n' +
        '      run(hl.dsp.window.float({ window = sel, action = "' + (floating ? 'on' : 'off') + '" }))\n' +
        '    end\n' +
        '  end)\n' +
        '  ' + reportLua('float') + '\n' +
        '  ' + restoreFocusLua('prevW', 'prevWs', 'cur') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// One atomic chunk that leaves `addr` in fullscreen mode `mode` (0 off, 1 maximized, 2 fullscreen)
// via the idempotent fullscreenBodyLua. Focus is restored because fullscreening a window on the
// ACTIVE workspace leaves Hyprland 0.56.2 with no active window (probe-fullscreen.sh). The toggle
// dispatch runs inside the inner pcall, but restoreFocusLua runs OUTSIDE it, so focus and the
// cursor still land back where they were even if the dispatcher throws — parity with
// tiledInsertLua's pcall-wrapped re-tile step and the old unfullscreenLua this replaces.
function setFullscreenLua(addr, mode) {
    var m = Math.max(0, Math.min(2, mode | 0))
    return (
        'function()\n' +
        '  ' + captureFocusLua() + '\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local ok, err = pcall(function()\n' +
        fullscreenBodyLua('"address:' + addr + '"', String(m)) + '\n' +
        '  end)\n' +
        reportLua(m === 0 ? 'un-fullscreen' : 'fullscreen') + '\n' +
        restoreFocusLua('prevW', 'prevWs', 'cur') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// The tile badge's un-fullscreen is the mode-0 case. Kept as its own name because the badge, the
// menu and the existing chunk test all refer to it.
function unfullscreenLua(addr) { return setFullscreenLua(addr, 0) }

// Raw Hyprland events after which the compositor may have moved keyboard focus to a WINDOW,
// which silently takes it away from this overlay's on-demand layer surface while the picker is
// still up. Each one is a place Hyprland calls fullWindowFocus/refocus:
//   closewindow      — the closed window was the focused one (Window.cpp, "refocus on a new window
//                      if needed"; it logs "ignoring a refocus" otherwise, hence the intermittency)
//   workspacev2      — a workspace switch focuses that workspace's last window
//                      (WorkspacePlacementController.cpp)
//   activespecialv2  — opening a special workspace focuses a window on it
//   focusedmonv2     — monitor focus moved, taking window focus with it
// The overlay held focus unconditionally until it became OnDemand (so the other-monitor catcher
// could receive presses); an exclusive layer could not lose it this way. The answer is not to go
// back — it is to re-grab (see regrabFocusLua), which the warp does without disturbing pointer
// routing. Deliberately NOT activewindowv2: focusing the layer can itself emit an activewindow
// change, and regrabbing on that would chase its own tail.
function focusStealingEvent(name) {
    return name === "closewindow" || name === "workspacev2" ||
           name === "activespecialv2" || name === "focusedmonv2"
}

// The overview's own layer surface has just been mapped (`openlayer>>omascape`). Hyprland 0.56.2
// gives a layer that grabs keyboard focus a wl_pointer.enter with the monitor's layout offset
// subtracted twice (LayerSurface.cpp:203: m_geometry is already global), so on a monitor that is
// not at (0,0) the overview believes the pointer is far outside itself, and a click made before
// any motion is dropped. The caller answers with regrabFocusLua(): a same-position warp makes
// Hyprland send a motion with correct coordinates. Exact match: the catchers ("omascape-catcher")
// are keyboard-None, never take that path, and must not warp. Remove this, and its caller in
// Overview.qml, once Omarchy ships a Hyprland containing d29916a (hyprwm/Hyprland#15899), which
// replaces that computation with simulateMouseMovement(). See
// docs/specs/2026-09-27-pointer-reseat-design.md.
function overviewMappedEvent(event) {
    return !!event && event.name === "openlayer" && event.data === "omascape"
}

// One atomic chunk that re-grants keyboard focus to this overlay's layer surface, by warping the
// cursor to where it already is.
//
// Why this is needed at all: when a window really closes, Hyprland refocuses another one if the
// closed window was the focused one (Window.cpp, "refocus on a new window if needed" — it logs
// "ignoring a refocus" otherwise, which is why the symptom is intermittent). Focusing a *window*
// takes keyboard focus away from an on-demand layer surface, which is what this overlay is, so the
// overview silently stops receiving keys — mid-Ctrl+W, the next keystroke lands in the window
// Hyprland just picked.
//
// Why a warp fixes it: mouseMoveUnified re-grants keyboard focus to the layer under the pointer
// whenever its interactivity is not `none` (InputManager.cpp). Warping to the SAME position is
// deliberate and sufficient — Actions::moveCursor calls warpTo(pos, true), and Hyprland's own
// simulateMouseMovement has to offset by a pixel specifically to AVOID counting as a refocus, so an
// unoffset warp does count. Every other action chunk already ends with a cursor restore and so
// never lost focus; close was the only one that did not, and the only one that did.
function regrabFocusLua() {
    return (
        'function()\n' +
        '  local cur = hl.get_cursor_pos()\n' +
        '  ' + restoreCursorLua('cur') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// One atomic chunk that closes every window on workspace `wsId`. The list is read INSIDE the
// compositor (HL.Workspace:get_windows() — a one-based table of HL.Window, verified in
// LuaWorkspace.cpp and by tests/integration/actions-probe.sh), not passed in, so windows the
// overview never laid out (a null _tileRect, or a workspace it is not showing) are closed too.
// Each close is guarded on its own: one window refusing must not stop the rest, and the failures
// are reported together in one notification rather than one per window.
function closeAllLua(wsId) {
    var ws = wsSelector(wsId)
    return (
        'function()\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local failed = {}\n' +
        '  local ok, err = pcall(function()\n' +
        '    local w = hl.get_workspace("' + ws + '")\n' +
        '    if not w or not w.get_windows then error("workspace ' + ws + ' not found", 0) end\n' +
        '    for _, win in ipairs(w:get_windows() or {}) do\n' +
        '      local a = tostring(win and win.address or "")\n' +
        '      if a ~= "" then\n' +
        '        if a:sub(1, 2) ~= "0x" then a = "0x" .. a end\n' +
        '        local s, e = pcall(function() run(hl.dsp.window.close({ window = "address:" .. a })) end)\n' +
        '        if not s then failed[#failed + 1] = a .. ": " .. tostring(e) end\n' +
        '      end\n' +
        '    end\n' +
        '  end)\n' +
        '  if ok and #failed > 0 then ok, err = false, table.concat(failed, "; ") end\n' +
        '  ' + reportLua('close all') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// One atomic chunk that moves the floating window `addr` to workspace `targetWs` (skipped when
// it is already there) and then to the exact global position `pos` — in that order, because a
// workspace transfer relocates a floating window (especially across monitors), so positioning
// must come after it. Both happen inside the compositor before the next frame, so nothing in
// the overlay has to survive to finish the move: an unloaded overlay loses only its optimistic
// tile, never the operation. Tiled windows return early (they take the tiled-insert chunk).
// The position payload keeps the exact-coordinate string form the old two-phase move used.
function floatingMoveLua(addr, targetWs, pos) {
    var ws = wsSelector(targetWs)
    var x = Math.round(pos.x), y = Math.round(pos.y)
    var same = isScratchpad(targetWs)
        ? 'w.workspace ~= nil and w.workspace.name == "' + SCRATCHPAD_NAME + '"'
        : 'w.workspace ~= nil and w.workspace.id == ' + ws
    return (
        'function()\n' +
        '  local sel = "address:' + addr + '"\n' +
        '  local w = hl.get_window(sel)\n' +
        '  if not w or not w.floating then return end\n' +
        '  ' + captureFocusLua() + '\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local same = ' + same + '\n' +
        '  local ok, err = pcall(function()\n' +
        '    if not same then run(hl.dsp.window.move({ workspace = "' + ws + '", follow = false, window = sel })) end\n' +
        '    run(hl.dsp.window.move({ x = "' + x + '", y = "' + y + '", window = sel }))\n' +
        '  end)\n' +
        '  ' + reportLua('floating move') + '\n' +
        '  ' + restoreFocusLua('prevW', 'prevWs', 'cur') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// One atomic chunk that moves workspace `wsId` to monitor `monitorName`. What the compositor then
// does depends on where the workspace was (CWorkspacePlacementController::moveWorkspaceToMonitor,
// 0.56.2): a hidden workspace arrives hidden and nothing on either screen changes; one that was
// active on a non-focused monitor also arrives hidden, its old monitor switching to another of its
// workspaces; one that was active on the FOCUSED monitor becomes the destination's active
// workspace, takes monitor focus with it and WARPS THE CURSOR to the destination's centre (the Lua
// dispatcher exposes no noWarpCursor). The chunk warps the cursor back so the pointer never leaves
// the overview's screen. Focus is deliberately not restored — the compositor's outcome stands.
// `blockByMon` (per-monitor mode only, a numbered workspace only) renumbers it afterwards — see
// adoptLua.
function workspaceMoveLua(wsId, monitorName, blockByMon) {
    var ws = wsSelector(wsId), pm = perMonitor(blockByMon) && wsId > 0
    return (
        'function()\n' +
        '  local cur = hl.get_cursor_pos()\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local ok, err = pcall(function()\n' +
        (pm ? '    ' + adoptLua(blockByMon) + '\n' +
              '    local w0 = hl.get_workspace(' + ws + ')\n' +
              '    local from = w0 and w0.monitor and w0.monitor.name\n' +
              '    local aw, fm = hl.get_active_workspace(), hl.get_active_monitor()\n' +
              '    local led, fname = aw ~= nil and aw.id == ' + ws + ', fm and fm.name\n' : '') +
        '    run(hl.dsp.workspace.move({ monitor = "' + monitorName + '", workspace = "' + ws + '" }))\n' +
        (pm ? '    local now = adopt(' + ws + ', "' + monitorName + '")\n' +
              '    if from and from ~= "' + monitorName + '" and settle(from) then\n' +
              '      if led then run(hl.dsp.focus({ workspace = tostring(now) }))\n' +
              '      elseif fname then run(hl.dsp.focus({ monitor = fname })) end\n' +
              '    end\n' : '') +
        '  end)\n' +
        '  ' + reportLua('move workspace') + '\n' +
        '  ' + restoreCursorLua('cur') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// One atomic chunk that swaps monitor `monitorA`'s active workspace with monitor `monitorB`'s.
// `wsId` is the workspace the menu row was drawn for: hl.dsp.workspace.swap_monitors acts on
// whatever is ACTIVE on monitorA at dispatch time (swapActiveWorkspaces, 0.56.2), and that monitor
// may have switched workspaces since the last rebuild — so the chunk verifies the identity first
// and refuses rather than swapping a workspace the user never chose. One dispatcher, so the swap
// itself can never half-apply.
// `blockByMon` (per-monitor mode only) renumbers both afterwards. The usual swap is between the
// same slot of two blocks (1 and 11), where each wants the id the other still holds: those two
// exchange ids through a spare one, so both screens keep the number they showed. Anything else
// is two adoptions (adoptLua).
function workspaceSwapLua(wsId, monitorA, monitorB, blockByMon) {
    var ws = wsSelector(wsId), pm = perMonitor(blockByMon) && wsId > 0
    return (
        'function()\n' +
        '  local cur = hl.get_cursor_pos()\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local ok, err = pcall(function()\n' +
        '    local a = hl.get_active_workspace("' + monitorA + '")\n' +
        '    if not a or tostring(a.id) ~= "' + ws + '" then\n' +
        '      error("workspace ' + ws + ' is no longer active on ' + monitorA + '", 0)\n' +
        '    end\n' +
        (pm ? '    ' + adoptLua(blockByMon) + '\n' +
              '    local b0 = hl.get_active_workspace("' + monitorB + '")\n' +
              '    local ia, ib = ' + ws + ', b0 and b0.id\n' : '') +
        '    run(hl.dsp.workspace.swap_monitors({ monitor1 = "' + monitorA + '", monitor2 = "' + monitorB + '" }))\n' +
        (pm ? '    local ba, bb = blocks["' + monitorA + '"], blocks["' + monitorB + '"]\n' +
              '    if ib and ib > 0 and ba ~= nil and bb ~= nil and ba ~= bb and blk(ia) == ba and blk(ib) == bb\n' +
              '       and (ia - 1) % 10 == (ib - 1) % 10 then\n' +
              '      local spare = 990001\n' +
              '      while has(spare) do spare = spare + 1 end\n' +
              '      run(hl.dsp.workspace.change_id({ workspace = tostring(ia), id = spare }))\n' +
              '      run(hl.dsp.workspace.change_id({ workspace = tostring(ib), id = ia }))\n' +
              '      run(hl.dsp.workspace.change_id({ workspace = tostring(spare), id = ib }))\n' +
              '    else\n' +
              '      adopt(ia, "' + monitorB + '")\n' +
              '      if ib and ib > 0 then adopt(ib, "' + monitorA + '") end\n' +
              '    end\n' : '') +
        '  end)\n' +
        '  ' + reportLua('swap workspaces') + '\n' +
        '  ' + restoreCursorLua('cur') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

function _center(b) { return { x: b.x + b.w / 2, y: b.y + b.h / 2 } }

// Spatial arrow-key navigation over the wrapped grid. dir: "left"|"right"|"up"|"down".
// Left/right move within the same row (vertical overlap required); up/down pick the nearest
// box above/below, weighting vertical distance and preferring the closest column. Returns the
// new index, or the current index when there is no box in that direction.
function navigate(boxes, currentIndex, dir) {
    if (currentIndex < 0 || currentIndex >= boxes.length) return currentIndex
    var c = _center(boxes[currentIndex]), rowH = boxes[currentIndex].h
    var best = -1, bestCost = Infinity
    for (var i = 0; i < boxes.length; i++) {
        if (i === currentIndex) continue
        var p = _center(boxes[i]), dx = p.x - c.x, dy = p.y - c.y, cost
        if (dir === "right") { if (dx <= 0 || Math.abs(dy) > rowH / 2) continue; cost = dx + Math.abs(dy) * 4 }
        else if (dir === "left") { if (dx >= 0 || Math.abs(dy) > rowH / 2) continue; cost = -dx + Math.abs(dy) * 4 }
        else if (dir === "down") { if (dy <= 0) continue; cost = dy + Math.abs(dx) * 0.5 }
        else if (dir === "up") { if (dy >= 0) continue; cost = -dy + Math.abs(dx) * 0.5 }
        else continue
        if (cost < bestCost) { bestCost = cost; best = i }
    }
    return best >= 0 ? best : currentIndex
}

// How much two spans overlap; 0 or less when they only touch (a gap-less split still leaves
// a pixel between the rects) or miss entirely.
function _span(a, aLen, b, bLen) { return Math.min(a + aLen, b + bLen) - Math.max(a, b) }

// Reading order over tiles: top row first, then left to right, address last so two windows
// with the same rect still have one stable order.
function _readingOrder(a, b) {
    return (a.y - b.y) || (a.x - b.x) || (a.address < b.address ? -1 : a.address > b.address ? 1 : 0)
}

// Spatial arrow navigation over real window rects. The workspace cards are a uniform grid, so
// `navigate` may take the nearest box in a direction and merely prefer the closest column;
// windows are arbitrary rects, where that rule sidesteps — Up from a full-height column lands
// on whatever sits beside it. So a direction here only accepts a neighbour that OVERLAPS the
// selected tile across the axis of travel: left/right need vertical overlap, up/down need
// horizontal overlap. Among those the nearest leading edge wins, so a neighbour is never
// jumped over; a dwindle split can leave two neighbours equally near, and those ties go to
// the larger overlap and then to reading order. Returns the new index, or the current one
// when nothing in that direction touches the tile.
function _navigateTiles(tiles, currentIndex, dir) {
    if (currentIndex < 0 || currentIndex >= tiles.length) return currentIndex
    var horizontal = dir === "left" || dir === "right"
    if (!horizontal && dir !== "up" && dir !== "down") return currentIndex
    var back = dir === "left" || dir === "up", c = tiles[currentIndex]
    var best = currentIndex, bestDist = Infinity, bestOverlap = 0
    for (var i = 0; i < tiles.length; i++) {
        if (i === currentIndex) continue
        var t = tiles[i]
        var lead = horizontal ? t.x - c.x : t.y - c.y
        if (back ? lead >= 0 : lead <= 0) continue
        var overlap = horizontal ? _span(c.y, c.h, t.y, t.h) : _span(c.x, c.w, t.x, t.w)
        if (overlap <= 0) continue
        var dist = Math.abs(lead), better = dist < bestDist
        if (!better && dist === bestDist)
            better = overlap > bestOverlap || (overlap === bestOverlap && _readingOrder(t, tiles[best]) < 0)
        if (better) { best = i; bestDist = dist; bestOverlap = overlap }
    }
    return best
}

// Tab order over the workspace boxes: by number, the scratchpad row last, wrapping. With no
// selection yet it counts from the focused workspace, so the first Tab after opening lands on
// the one after where you are -- the Cmd+Tab / Alt+Tab habit of "the next thing", not "this".
// Returns the new index, or -1 when there are no boxes.
function cycleWorkspace(boxes, currentIndex, step) {
    if (!boxes || !boxes.length) return -1
    var order = []
    for (var i = 0; i < boxes.length; i++) order.push(i)
    function key(idx) {
        var id = boxes[idx].workspaceId
        return isScratchpad(id) ? Infinity : id
    }
    order.sort(function (a, b) { return key(a) - key(b) })
    var pos = order.indexOf(currentIndex)
    if (pos < 0) {
        for (var j = 0; j < order.length; j++) if (boxes[order[j]].focused) { pos = j; break }
    }
    if (pos < 0) return order[step > 0 ? 0 : order.length - 1]
    return order[((pos + step) % order.length + order.length) % order.length]
}

// Arrow keys over the windows of one workspace: spatial over the tiles' canvas rects, by the
// touching-neighbour rule of `_navigateTiles`. With no window targeted yet the first press
// takes the first (or, for left/up, the last) window in reading order. Returns the address, or
// "" when the workspace has no windows; stays put when there is nothing in that direction.
function navigateWindows(tiles, wsId, current, dir, skip) {
    var list = []
    for (var i = 0; i < tiles.length; i++) {
        var t = tiles[i]
        if (t.wsid !== wsId) continue
        if (skip && skip[t.address]) continue
        list.push({ address: t.address, x: t.x, y: t.y, w: t.w || 0, h: t.h || 0 })
    }
    if (!list.length) return ""
    var idx = -1
    for (var j = 0; j < list.length; j++) if (list[j].address === current) { idx = j; break }
    if (idx < 0) return cycleWindows(tiles, wsId, "", dir === "left" || dir === "up" ? -1 : 1, skip)
    // Centred floating windows can share a centre despite having different sizes. None is
    // spatially left/right/above/below another, so visit those peers in reading order first.
    // Do not wrap: the next press at either end must still be able to leave the group.
    var center = _center(list[idx]), peers = []
    for (var k = 0; k < list.length; k++) {
        var p = _center(list[k])
        if (p.x === center.x && p.y === center.y) peers.push(list[k])
    }
    peers.sort(_readingOrder)
    var step = dir === "left" || dir === "up" ? -1 : dir === "right" || dir === "down" ? 1 : 0
    for (var n = 0; n < peers.length; n++) {
        if (peers[n].address === current && n + step >= 0 && n + step < peers.length)
            return peers[n + step].address
    }
    return list[_navigateTiles(list, idx, dir)].address
}

function hitWorkspace(boxes, px, py) {
    for (var i = 0; i < boxes.length; i++) {
        var b = boxes[i]
        if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h)
            return b.workspaceId
    }
    return null
}

// Index of the box showing workspace `id`, or -1.
function indexOfWorkspace(boxes, id) {
    for (var i = 0; i < boxes.length; i++) if (boxes[i].workspaceId === id) return i
    return -1
}

function diffByAddress(prevAddresses, nextTiles) {
    var prev = {}
    for (var i = 0; i < prevAddresses.length; i++) prev[prevAddresses[i]] = true
    var next = {}, adds = [], updates = []
    for (var j = 0; j < nextTiles.length; j++) {
        var t = nextTiles[j]
        next[t.address] = true
        if (prev[t.address]) updates.push(t); else adds.push(t)
    }
    var removes = []
    for (var a in prev) if (!next[a]) removes.push(a)
    return { adds: adds, updates: updates, removes: removes }
}

// Pixels per tick, ramping smoothly up to 900 px/s within a 48px edge band.
function edgeScrollDelta(pointer, viewport, offset, content, elapsedMs) {
    var limit = Math.max(0, content - viewport)
    if (limit === 0 || viewport <= 0) return 0
    var band = Math.min(48, viewport / 2), velocity = 0
    if (pointer < band) velocity = -Math.min(1, (band - pointer) / band)
    else if (pointer > viewport - band) velocity = Math.min(1, (pointer - viewport + band) / band)
    return Math.max(0, Math.min(limit, offset + velocity * 900 * elapsedMs / 1000)) - offset
}

// ---- motion policy and user config ----

// "auto" follows Hyprland's animations:enabled; "full" / "off" override it. Unknown values
// are "auto", so a typo in omascape.json never freezes the picker.
function motionPolicy(configured, hyprAnimations) {
    if (configured === "full" || configured === "off") return configured
    return hyprAnimations ? "full" : "off"
}

// Parse `hyprctl -j getoption animations:enabled`. Hyprland 0.56 reports {"bool": true};
// older builds reported {"int": 1}. Anything unreadable counts as enabled: a failed probe
// must not lose motion.
function hyprAnimationsEnabled(json) {
    var o = null
    try { o = JSON.parse(String(json || "")) } catch (e) { return true }
    if (!o || typeof o !== "object") return true
    if (typeof o["bool"] === "boolean") return o["bool"]
    if (typeof o["int"] === "number") return o["int"] !== 0
    return true
}

// Share-time reminder frame colour (docs/specs/2026-09-12-lock-design.md, addendum): only the
// `rgb(hhhhhh)` / `rgba(hhhhhhhh)` hex forms are accepted — Hyprland's own colour syntax, kept
// for continuity with the rest of the user's Hyprland config even though the frame is now drawn
// by the shell. `lockColorToQml` converts an accepted value to QML's `#aarrggbb` order and
// rejects everything else, so an unvalidated string can never reach a colour property.
var LOCK_BORDER_RE = /^rgba?\([0-9a-fA-F]{6}([0-9a-fA-F]{2})?\)$/

// ~/.config/omarchy/omascape.json → a fully-defaulted settings object. Every key has a default;
// a missing file, a parse error, a wrong type or an unknown key never changes behaviour.
// Whether the Omarchy bar is drawing itself transparent. This lives in the SHELL's config,
// not ours: double-clicking the bar calls mutateShellConfig and writes `bar.transparent`
// there. It matters because an attached card paints the bar's colour TOKEN, which does not
// change when the bar switches to painting nothing -- so without this the card keeps the
// bar's configured background while the bar shows the desktop through itself.
//
// Fails to `false` on anything unexpected: a missing file, a malformed one, or a bar subtree
// that is not an object. False means "paint the bar's colour", which is the behaviour that
// was correct before this existed.
// The current wallpaper as a file URL, from `readlink -f` output.
//
// Resolved, not the symlink itself: Qt caches Image sources by URL, so pointing an Image at
// ~/.local/state/omarchy/current/background would keep serving the first wallpaper of the
// session after a theme switch. Omarchy's own background plugin resolves it the same way.
//
// Encoded per PATH SEGMENT, not with encodeURI over the whole path. encodeURI deliberately
// preserves the URI-reserved characters, "#" among them -- so a wallpaper living at
// /home/u/wall#2.jpg would produce a URL whose path ends at "wall", with "#2.jpg" read as a
// fragment, and Qt would quietly fail to load it. encodeURIComponent encodes those, and
// rejoining with a literal "/" keeps the path structure it would otherwise have escaped.
//
// Anything that is not an absolute path yields "" -- the caller treats that as "no wallpaper"
// and falls back to a painted colour, which is the behaviour from before this existed.
// The tinted-glass mix used behind the wells and the bottom bar when the picker is showing the
// wallpaper. Takes and returns components in 0..1; the view wraps the result with an alpha.
//
// 12% accent, 88% background -- deliberately NOT accent-dominant, though accent is what the
// colour is FOR. Most themes' accents are light: rose-pine's #ebbcba is luminance 0.78 against
// a background of 0.10. A light-dominant mix laid over a photograph washes it out instead of
// darkening it, and the workspace numerals -- foreground at 0.10 alpha -- come out less
// readable rather than more. 12% reads as a deliberate tint while the background still does
// the darkening.
var GLASS_ACCENT = 0.12
function glassMix(bg, accent) {
    if (!bg) return { r: 0, g: 0, b: 0 }
    var tint = accent || bg
    function ch(b, a) {
        var bn = Number(b), an = Number(a)
        if (!isFinite(bn)) bn = 0
        if (!isFinite(an)) an = bn            // a broken accent degrades to plain background
        return bn * (1 - GLASS_ACCENT) + an * GLASS_ACCENT
    }
    return { r: ch(bg.r, tint.r), g: ch(bg.g, tint.g), b: ch(bg.b, tint.b) }
}

function wallpaperUrl(raw) {
    var path = String(raw || "").replace(/^\s+|\s+$/g, "")
    if (path.length === 0 || path.charAt(0) !== "/") return ""
    var parts = path.split("/")
    for (var i = 0; i < parts.length; i++) parts[i] = encodeURIComponent(parts[i])
    return "file://" + parts.join("/")
}

function shellBarTransparent(raw) {
    var o
    try { o = JSON.parse(String(raw || "")) } catch (e) { return false }
    if (!o || typeof o !== "object") return false
    return !!(o.bar && typeof o.bar === "object" && o.bar.transparent === true)
}

// Why a config file could not be used, or "" when it is fine.
//
// Separate from parseConfig because the two want opposite things: parseConfig must be TOTAL --
// it always returns a usable settings object, so a broken file degrades to defaults rather
// than breaking the picker -- and that totality is exactly what swallows the reason. This
// recovers the reason so the user can be told, without making parseConfig fallible.
//
// An empty or whitespace-only file is NOT an error: that is what a missing file looks like by
// the time apply("") is called, and an empty file is a legitimate "use every default".
//
// The settings panel's model: one row per key parseConfig returns, in display order.
//
// SETTING_ORDER controls display order and is the schema drift detector: the Tier 1 test
// directly asserts it names every config key. Derived from the CONFIG OBJECT, so a key added to
// parseConfig and forgotten from SETTING_ORDER fails that test in CI.
//
// `lockBorder` is deliberately not editable: it is an rgb(hhhhhh) string and wants a real colour
// picker. It is still listed, because a setting you cannot see is worse than one you cannot
// change from here.
var SETTING_LABELS = {
    anchor: "anchor", activate: "activate", scrim: "scrim", hint: "hints",
    motion: "motion", workspaces: "workspaces", workspaceMode: "numbering",
    lockBorderSize: "lock frame",
    lockBorder: "lock colour"
}
var SETTING_ORDER = ["anchor", "activate", "scrim", "hint", "motion",
                     "workspaces", "workspaceMode", "lockBorderSize", "lockBorder"]
// One sentence per setting, shown under the selection. The panel is the only place most users
// ever meet these key names, and several of them do not explain themselves -- "lock frame" was
// unreadable to the author of the feature on first sight. Every key in SETTING_ORDER must have
// one (asserted in Tier 1), so a setting added later cannot ship as a bare name.
var SETTING_HELP = {
    anchor: "where the picker sits: centred on screen, or dropped from the top bar",
    activate: "what a digit or a click does: jump straight there, or select and confirm with \u21b5",
    scrim: "dim the desktop behind the picker",
    hint: "show the key hints under the grid",
    motion: "animations; auto follows Hyprland's own animation setting",
    workspaces: "always show workspaces 1-N, empty ones included; 0 shows only the ones that exist",
    workspaceMode: "auto follows Omarchy; global is one 1-10 for all screens, per-monitor a 1-10 for each",
    lockBorderSize: "thickness in px of the frame marking a shared workspace; 0 turns it off",
    lockBorder: "colour of that frame, as rgb(hhhhhh) -- edit the file to change it"
}
function settingsRows(cfg) {
    if (!cfg) return []
    var rows = [], seen = {}, i, k
    for (i = 0; i < SETTING_ORDER.length; i++) {
        k = SETTING_ORDER[i]
        if (!(k in cfg)) continue
        seen[k] = true
        rows.push({ key: k, label: SETTING_LABELS[k] || k, value: cfg[k],
                    help: SETTING_HELP[k] || "", editable: k !== "lockBorder" })
    }
    // Anything parseConfig returns that SETTING_ORDER has not been told about still gets a row,
    // at the end, rather than vanishing. This keeps a drifted build honest to its user: they see
    // the setting exists even if the panel was not wired to edit it. CI catches drift via the
    // SETTING_ORDER assertion in the test, not via this fallback.
    for (k in cfg)
        if (!seen[k]) rows.push({ key: k, label: k, value: cfg[k], help: "", editable: false })
    return rows
}

// A JSON array or scalar parses cleanly and is still unusable -- parseConfig reads properties
// off it, finds none, and returns every default. Silent, and indistinguishable from an empty
// file, so it is reported too.
function configParseError(raw) {
    var text = String(raw === undefined || raw === null ? "" : raw).replace(/^\s+|\s+$/g, "")
    if (text.length === 0) return ""
    var parsed
    try {
        parsed = JSON.parse(text)
    } catch (e) {
        // The engine's message carries the line and column, which is the useful part; the
        // "JSON.parse:" prefix is not. notifyLua truncates whatever survives.
        var why = String((e && e.message) || "").replace(/^JSON\.parse:\s*/, "")
        return why.length > 0 ? why : "invalid JSON"
    }
    if (parsed === null) return "the file contains null, not an object"
    if (Array.isArray(parsed)) return "the file contains a JSON array, not an object"
    if (typeof parsed !== "object") return "the file contains a " + typeof parsed + ", not an object"
    return ""
}

function parseConfig(raw) {
    var o = {}
    try { o = JSON.parse(String(raw || "")) || {} } catch (e) { o = {} }
    if (typeof o !== "object") o = {}
    return {
        scrim: (typeof o.scrim === "boolean") ? o.scrim : true,
        hint: (typeof o.hint === "boolean") ? o.hint : true,
        workspaces: (typeof o.workspaces === "number" && isFinite(o.workspaces))
            ? Math.max(0, Math.floor(o.workspaces)) : 10,
        motion: (o.motion === "full" || o.motion === "off") ? o.motion : "auto",
        // Which presentation the picker uses. "bar" hangs it off the top bar full-width;
        // anything else keeps the centred card. Validated like `motion` — an unknown value is
        // a typo in a hand-edited file, and a typo must not change how the picker is anchored.
        anchor: (o.anchor === "bar" || o.anchor === "center") ? o.anchor : "center",
        activate: (o.activate === "select") ? "select" : "enter",
        // How workspaces are numbered (effectiveBlocks). "auto" follows Omarchy; the other two
        // are for a setup auto reads wrongly. A typo must not flip the numbering: unknown is auto.
        workspaceMode: (o.workspaceMode === "global" || o.workspaceMode === "per-monitor")
            ? o.workspaceMode : "auto",
        lockBorder: (typeof o.lockBorder === "string" && LOCK_BORDER_RE.test(o.lockBorder))
            ? o.lockBorder : "rgb(ff4444)",
        lockBorderSize: (typeof o.lockBorderSize === "number" && isFinite(o.lockBorderSize))
            ? Math.max(0, Math.min(20, Math.floor(o.lockBorderSize))) : 6
    }
}

// The next value for a setting, `dir` +1 or -1.
//
// TOTAL: an unknown key, a non-editable one, or a value outside the set comes back as something
// valid rather than throwing or inventing. A panel that silently rewrote a value it did not
// recognise would be worse than one that did nothing.
//
// Enums WRAP; the two numeric settings CLAMP. Wrapping a stepper from 0 round to 20 on a single
// Left press would be startling, and there is no way to express "I meant the end" on a keyboard
// row.
var SETTING_CYCLES = {
    anchor: ["center", "bar"],
    activate: ["enter", "select"],
    motion: ["auto", "full", "off"],
    workspaceMode: ["auto", "global", "per-monitor"],
    scrim: [true, false],
    hint: [true, false]
}
var SETTING_RANGES = { workspaces: [0, 20], lockBorderSize: [0, 20] }
function nextSettingValue(key, current, dir) {
    var step = Number(dir) < 0 ? -1 : 1
    var cycle = SETTING_CYCLES[key]
    if (cycle) {
        var at = cycle.indexOf(current)
        if (at < 0) return cycle[0]                 // out of set: land somewhere valid
        return cycle[(at + step + cycle.length) % cycle.length]
    }
    var range = SETTING_RANGES[key]
    if (range) {
        var n = Number(current)
        if (!isFinite(n)) return range[0]
        return Math.max(range[0], Math.min(range[1], Math.round(n) + step))
    }
    return current                                   // not ours to change
}

// ---- Find (docs/specs/2026-09-11-find-design.md) ----------------------------------------
// Fuzzy subsequence ranking over class and title. Pure: the Overview hands in the window list
// `buildInput()` produced (special workspaces already excluded) in layout order, and gets back
// `[{ address, score }]`, best first. Equal scores keep input order, so the ranking never
// jitters between keystrokes.
var FIND_CLASS_BONUS = 2          // "slack" must rank the Slack app above a tab titled "Slack …"
var FIND_LENGTH_PENALTY = 0.01    // per haystack character: shorter wins a tie
var FIND_LENGTH_CAP = 80          // characters of haystack that count toward the penalty; beyond this length no longer discriminates
function _wordStart(hay, i) {
    if (i === 0) return true
    var c = hay.charAt(i - 1)
    return c === " " || c === "-" || c === "_" || c === "." || c === "/" || c === ":"
}
// Score of `needle` as a subsequence of `hay` (both lowercase), or null when it is not one.
// Best alignment, not first occurrence: a dynamic programme over (query char, haystack
// position). Per matched character: 1, +2 when it directly follows the previous matched
// character, +3 at a word start. Greedy first-occurrence would trap "ab" on the isolated 'a' of
// "xax ab" and miss the whole word. O(n·m) per haystack; n is a few characters. The length
// penalty is capped at FIND_LENGTH_CAP characters so a real match always scores above zero and
// a very long title cannot outweigh a word-start bonus.
function fuzzyScore(needle, hay) {
    var n = needle.length, m = hay.length
    if (!n || n > m) return null
    var NEG = -Infinity, prev = null
    for (var i = 0; i < n; i++) {
        var c = needle.charAt(i), cur = new Array(m), bestBefore = NEG   // best of prev[0..j-1]
        for (var j = 0; j < m; j++) {
            if (i > 0 && j >= 1 && prev[j - 1] > bestBefore) bestBefore = prev[j - 1]
            cur[j] = NEG
            if (hay.charAt(j) !== c) continue
            var base = 1 + (_wordStart(hay, j) ? 3 : 0)
            if (i === 0) { cur[j] = base; continue }
            var from = bestBefore                                   // gapped
            if (j >= 1 && prev[j - 1] !== NEG && prev[j - 1] + 2 > from) from = prev[j - 1] + 2   // consecutive
            if (from !== NEG) cur[j] = from + base
        }
        prev = cur
    }
    var best = NEG
    for (var k = 0; k < m; k++) if (prev[k] > best) best = prev[k]
    return best === NEG ? null : best - Math.min(m, FIND_LENGTH_CAP) * FIND_LENGTH_PENALTY
}
function findMatches(query, windows) {
    var q = String(query || "").toLowerCase()
    if (!q.length) return []
    var out = []
    for (var i = 0; i < windows.length; i++) {
        var w = windows[i]
        var sc = fuzzyScore(q, String(w.cls || "").toLowerCase())
        if (sc !== null) sc += FIND_CLASS_BONUS
        var st = fuzzyScore(q, String(w.title || "").toLowerCase())
        var best = sc === null ? st : (st === null ? sc : Math.max(sc, st))
        if (best === null) continue
        out.push({ address: w.address, score: best, order: i })
    }
    // Scores are doubles. A class hit computes (base − penalty) + bonus and a title hit
    // (base + bonus) − penalty; mathematically equal scores can differ by one ulp and skip
    // the order tie-break. Unreachable with realistic window names (0 of 300k cases); if this
    // line is touched, add the bonus before subtracting the penalty.
    out.sort(function (a, b) { return (b.score - a.score) || (a.order - b.order) })
    return out.map(function (m) { return { address: m.address, score: m.score } })
}
// Does a key event's `text` extend the query? Returns the new query, or `query` unchanged.
// Control characters never do (Backspace, Escape, Return and Tab all arrive with non-empty
// text on Qt), and whitespace never starts a query. Digits are accepted here: whether a digit
// jumps instead is decided by the key handler, from whether the query is empty.
function appendQueryText(query, text) {
    var q = String(query || ""), t = String(text || "")
    if (!t.length) return q
    for (var i = 0; i < t.length; i++) {
        var c = t.charCodeAt(i)
        if (c < 0x20 || c === 0x7f) return q
    }
    if (!q.length && !t.trim().length) return q
    return q + t
}

// Arrow keys while a query is active: the same nearest-in-direction rule as `navigate`, but only
// over boxes whose workspace holds a match, so Right from ws 2 lands on ws 4 when 3 has no
// match and Down from ws 1 lands on ws 6 like it does without a query. `matchWs[i]` is the
// workspace id of the i-th ranked match; returns the match index to select — the best-ranked
// match on the chosen workspace — or `current` when there is nowhere to go.
function navigateMatches(boxes, matchWs, current, dir) {
    var has = {}
    for (var i = 0; i < matchWs.length; i++) has[matchWs[i]] = true
    var cand = []
    for (var b = 0; b < boxes.length; b++) if (has[boxes[b].workspaceId]) cand.push(boxes[b])
    if (!cand.length) return current
    var curWs = (current >= 0 && current < matchWs.length) ? matchWs[current] : -1
    var ci = indexOfWorkspace(cand, curWs)
    var ni = ci < 0 ? 0 : navigate(cand, ci, dir)
    var ws = cand[ni].workspaceId
    for (var m = 0; m < matchWs.length; m++) if (matchWs[m] === ws) return m
    return current
}

// ---- Actions (docs/specs/2026-09-15-actions-design.md) -----------------------------------
// The subject of an action. Pure: the view resolves the pointer to a tile/well and hands the
// result in, so this file never touches a delegate or a coordinate system.

// Address of the drawn tile under (px, py), or "". `candidates` are the DISPLAYED rects
// ({ address, x, y, w, h, z }) the view collects from the delegates — scale already folded in,
// so a hovered tile hit-tests at the size it is painted. Highest `z` wins; a tie goes to the
// later candidate, which is the one the Repeater paints on top. The hit test is inclusive on
// all four edges, so a pointer exactly on the shared border of two abutting tiles counts as
// inside both and the z-tie rule picks the later one. Unlike `hitWorkspace`/`tiledDropPlan`
// there is no nearest-rect fallback: an action must never reach a tile the pointer is not
// actually over.
function tileAt(candidates, px, py) {
    var best = null
    for (var i = 0; i < candidates.length; i++) {
        var c = candidates[i]
        if (px < c.x || px > c.x + c.w || py < c.y || py > c.y + c.h) continue
        if (!best || c.z >= best.z) best = c
    }
    return best ? best.address : ""
}

// "Most recent input device wins" — under the "enter" activate policy. A live pointer (see
// Overview.pointerLive) names what it is over and nothing else — over empty canvas an action has
// NO target, deliberately: silently falling back to the keyboard would make Ctrl+W close a window
// the user is not looking at.
// Under the "select" policy the pointer is not a targeting device at all — pointing highlights,
// clicking selects — so the pointer branch is skipped entirely and the keyboard precedence below
// is the whole rule, empty canvas included. See docs/specs/2026-09-18-activate-select-design.md.
// Otherwise the keyboard: while a query is active the target is the find match and nothing
// else — a query with no match is a TERMINAL "no target", not a fall-through to the cursor or
// the selected workspace. Without that, a mistyped search plus Enter would jump to whatever
// workspace happens to be selected: worse than inert. (Query and cursor cannot both be active
// in the running overview — setQuery() clears the cursor — so this branch never actually needs
// to choose between them; it is written terminal anyway so a future refactor cannot reopen the
// fall-through by "simplifying" it back in.) With no query, the window cursor, then the selected
// workspace.
function target(input) {
    if (!input.selectMode && input.pointerLive) {
        if (input.pointerTileAddress) return { kind: "window", address: input.pointerTileAddress }
        if (hasWs(input.pointerWorkspaceId)) return { kind: "workspace", id: input.pointerWorkspaceId }
        return null
    }
    if (input.query && input.query.length)
        return input.matchAddress ? { kind: "window", address: input.matchAddress } : null
    if (input.cursorAddress) return { kind: "window", address: input.cursorAddress }
    if (hasWs(input.selectedId)) return { kind: "workspace", id: input.selectedId }
    return null
}

// Next/previous window of workspace `wsId` in reading order (y, then x, then address so the
// order can never depend on model insertion). `tiles` must be pre-mapped into the shape
// { address, wsid, x, y } (from raw model rows with wx/wy) so a row cannot collide with a
// QML delegate's own x/y. `skip` is an address→true map of windows with an outstanding close
// request — they are not cycle stops, which is what stops a repeated Ctrl+W from landing back on
// a window it already asked to close. Returns "" when the workspace has no eligible window.
function cycleWindows(tiles, wsId, current, step, skip) {
    var list = []
    for (var i = 0; i < tiles.length; i++) {
        var t = tiles[i]
        if (t.wsid !== wsId) continue
        if (skip && skip[t.address]) continue
        list.push(t)
    }
    if (!list.length) return ""
    list.sort(_readingOrder)
    var idx = -1
    for (var j = 0; j < list.length; j++) if (list[j].address === current) { idx = j; break }
    if (idx < 0) return (step > 0 ? list[0] : list[list.length - 1]).address
    return list[((idx + step) % list.length + list.length) % list.length].address
}

// ✎ 2026-09-18 The one window a workspace names unambiguously, or "" when it names none or
// several. A workspace is not a closable thing, so Ctrl+W on a workspace target does nothing —
// EXCEPT here, where there is no ambiguity left to protect the user from: on a single-window
// workspace, close and close-all are the same act, which is why `workspaceMenuRows` already
// hides Close all below two windows. `skip` is the same pendingCloses set `cycleWindows` takes,
// so a window already asked to close does not count: its tile is drawn dimmed, and the rule
// matches what is on screen. Deliberately NOT folded into `target()` — widening the shared
// target rule would also change what Enter does on a one-window workspace.
function loneWindow(tiles, wsId, skip) {
    if (!hasWs(wsId)) return ""
    var found = ""
    for (var i = 0; i < tiles.length; i++) {
        var t = tiles[i]
        if (t.wsid !== wsId) continue
        if (skip && skip[t.address]) continue
        if (found) return ""            // a second candidate: the workspace names no single window
        found = t.address
    }
    return found
}

// Menu highlight movement: wrapping, and from "none" onto the first (down) or last (up) row.
// Takes the ITEM LIST, not a count, so it can step past a separator (`{ separator: true }`, no
// id, not hoverable or activatable): the highlight must never land on one, whether arrived at by
// stepping or by wrapping off either end. `index < 0` ("none") is treated as sitting just before
// index 0 (stepping down) or just after the last index (stepping up), so the same wrap-and-skip
// loop below handles every case uniformly.
function menuNavigate(items, index, step) {
    var count = items.length
    if (!(count > 0)) return -1
    var i = index < 0 ? (step > 0 ? 0 : count - 1)
                       : ((index + step) % count + count) % count
    for (var n = 0; n < count; n++) {
        if (!items[i].separator) return i
        i = ((i + step) % count + count) % count
    }
    return -1   // degenerate: every item is a separator
}

// Monitor names are interpolated into quoted Lua strings inside the move/swap chunks. Anything
// outside this alphabet is refused here, in JavaScript, before it can reach a chunk at all —
// the same defence `validLockSelector` gives the lock chunks.
var MONITOR_NAME_RE = /^[A-Za-z0-9._-]+$/
function validMonitorName(name) { return typeof name === "string" && MONITOR_NAME_RE.test(name) }

// Nerd Font glyphs (nf-md-laptop / nf-md-monitor). Internal panels are eDP/LVDS/DSI connectors,
// everything else is an external screen. Lives here rather than in Overview so `menuItems` can
// stay pure and the monitor chips and the menu can never disagree about which glyph a monitor gets.
function monitorGlyph(name) { return /^(eDP|LVDS|DSI)/i.test(name) ? "\u{F0322}" : "\u{F0379}" }

// Lock/Unlock, Move to <monitor>, Swap with <monitor>, Close all windows — the rows that act on
// a workspace as a CONTAINER. Shared by the workspace-target menu (below) and the window-target
// menu's group below the separator (docs/specs/2026-09-15-actions-design.md, "The menu",
// addenda 2026-09-17 and 2026-09-18), so the two can never disagree about what a workspace
// offers or in what order.
function workspaceMenuRows(b, monitors) {
    var out = []
    out.push(b.armed ? { id: "unlock", label: "Unlock" } : { id: "lock", label: "Lock" })
    // Monitor operations need a workspace the compositor actually has, on a machine with
    // somewhere to send it. The scratchpad has no monitor of its own to move between.
    var others = []
    if (!b.special && !b.synthetic) {
        var mons = monitors || []
        for (var i = 0; i < mons.length; i++) {
            var n = mons[i] ? mons[i].name : null
            if (!validMonitorName(n) || n === b.monitorName) continue
            others.push(n)
        }
    }
    for (var m = 0; m < others.length; m++)
        out.push({ id: "move:" + others[m], label: "Move to " + others[m], glyph: monitorGlyph(others[m]) })
    // Swap exchanges the two monitors' ACTIVE workspaces (swapActiveWorkspaces, 0.56.2), so it is
    // only offered for a workspace its monitor is actually showing.
    if (b.active)
        for (var s = 0; s < others.length; s++)
            out.push({ id: "swap:" + others[s], label: "Swap with " + others[s], glyph: monitorGlyph(others[s]) })
    // ✎ Close all needs MORE THAN ONE window (2026-09-18), not merely an occupied workspace:
    // above a single window it is Close wearing a longer label and a confirmation dialog, and
    // offering both invites picking the heavier one by accident. Last in the group, the furthest
    // row from the window menu's own Close.
    if (b.windowCount > 1) out.push({ id: "closeAll", label: "Close all windows" })
    return out
}

// The rows a context menu shows for `tgt`. Pure: `ctx` carries the window record
// (`_windowByAddress`), the box record (`layout()`'s own output — the WINDOW's own workspace
// box for a window target, ✎ 2026-09-17, not necessarily the selected one) and the monitor
// list, all re-read on every rebuild, so an open menu follows the compositor rather than a
// snapshot. Anything that does not apply is HIDDEN, never greyed, and every id names the state
// it will set — never a toggle, so a stale activation is at worst a no-op inside the compositor.
function menuItems(tgt, ctx) {
    if (!tgt || !ctx) return []
    var out = []
    if (tgt.kind === "window") {
        var w = ctx.win
        if (!w) return []                               // gone: the caller dismisses on an empty list
        out.push({ id: "close", label: "Close" })
        out.push(w.floating ? { id: "tile", label: "Tile" } : { id: "float", label: "Float" })
        out.push(fullscreenMode(w) > 0 ? { id: "unfullscreen", label: "Exit fullscreen" }
                                       : { id: "fullscreen", label: "Fullscreen" })
        // ✎ A window's menu also carries its workspace's actions, below a separator — Close all
        // among them (2026-09-18, reversing the 2026-09-17 addendum that put it beside Close):
        // grouped by SCOPE, so nothing acting on every window sits among the rows acting on this
        // one. Needs the window's OWN workspace box, which may be null (the workspace vanished a
        // settle tick before this refresh) — then there is simply no group. Lock/Unlock is
        // unconditional (see workspaceMenuRows), so whenever `wb` exists the group is non-empty
        // and the separator never has nothing under it.
        var wb = ctx.box
        if (wb) {
            var wsRows = workspaceMenuRows(wb, ctx.monitors)
            if (wsRows.length) {
                out.push({ id: "separator", separator: true })
                out = out.concat(wsRows)
            }
        }
        return out
    }
    var b = ctx.box
    if (!b) return []
    return workspaceMenuRows(b, ctx.monitors)
}

// A press of a modifier key ALONE. It belongs to no class: it must not drive the menu (Ctrl then
// W would otherwise dismiss and then close a window) and must not clear pointer liveness (hover +
// Ctrl+W could never work, because the Ctrl press would go stale before the W arrived).
function isModifierKey(key) {
    return key === 0x01000020 ||   // Qt.Key_Shift
           key === 0x01000021 ||   // Qt.Key_Control
           key === 0x01000023 ||   // Qt.Key_Alt
           key === 0x01000022 ||   // Qt.Key_Meta
           key === 0x01000024 ||   // Qt.Key_CapsLock
           key === 0x01001103      // Qt.Key_AltGr
}

// An ACTION key reads pointer liveness and leaves it unchanged — "do this to what I am pointing
// at", not "I am on the keyboard now" — so a second Ctrl+W cannot silently switch from the
// hovered window to the window cursor. Everything else is navigation or query intent and clears
// liveness on entry. `chord` is the event's Ctrl/Alt/Meta mask.
function isActionKey(key, chord, ctrlMask) {
    if (chord === ctrlMask && key === 0x57) return true            // Ctrl+W (Qt.Key_W)
    if (chord) return false
    // Return, Enter, and Space (peek). Space acts on the target exactly as the other two do, so
    // it must read pointer liveness rather than clearing it — see the peek spec, "`Space` is an
    // action key". A chorded Space is excluded by the line above.
    return key === 0x01000004 || key === 0x01000005 || key === 0x20
}

// The "select" activate policy's digit rule (docs/specs/2026-09-18-activate-select-design.md).
// Pure: `boxes` is the same plain layout array indexOfWorkspace reads, so the whole gesture is
// decided here rather than half here and half in the key handler.
//
// The box test comes FIRST, and that ordering is the rule, not an optimisation. hasWs() tests an
// id for validity, not a box for existence, so without this a digit for a workspace with no box
// would arm the latch and a second press would enter a workspace the user never saw selected.
// Testing it first also covers, with no extra case, a box that disappears between the two presses.
//
// The latch is the PREVIOUS key code, not the previous workspace: "2" then "3" must select 3, not
// enter it. Returns null for anything that is not a digit; `latch` in the result is always what
// the caller should store.
//
// `autoRepeat` is handled here rather than by an early return in the key handler so that "a
// repeat is a true no-op" is a Tier 1 assertion: QtTest's QML key API cannot synthesise a real
// auto-repeat event (tests/ui/actions.qml:431), so the offscreen suite could never cover it.
// It is checked BEFORE the box lookup, because a repeat must change nothing at all — including
// the latch of a digit whose box has since gone.
function digitActivate(key, latch, boxes, autoRepeat, base) {
    if (key < 0x30 || key > 0x39) return null            // Qt.Key_0 .. Qt.Key_9 (ASCII)
    // Qt.Key_0 is workspace 10; `base` offsets into the focused monitor's per-monitor block.
    var id = ((key === 0x30) ? 10 : key - 0x30) + (base | 0)
    if (autoRepeat) return { action: "none", id: id, index: -1, latch: latch }
    var index = indexOfWorkspace(boxes || [], id)
    if (index < 0) return { action: "none", id: id, index: -1, latch: 0 }
    if (latch === key) return { action: "enter", id: id, index: index, latch: 0 }
    return { action: "select", id: id, index: index, latch: key }
}

// Key repeats that arrive as real key events (docs/specs/2026-09-29-synthetic-key-repeat-design.md).
// Under an input method (fcitx5 — Omarchy's default — once a text-input window has had focus),
// a held key repeats as a release and a press 1 ms apart, BOTH with isAutoRepeat false (measured
// 2026-09-29), so every guard that trusted the flag read a hold as a stream of fresh presses: the
// peek flickered, and a held Ctrl+W would close a window per repeat. A release is therefore only
// provisional for KEY_RELEASE_GRACE_MS; a press of the same key inside it is a repeat and the
// release is dropped. 50 ms sits between the measured 1 ms gap and the ~80 ms a person needs to
// re-press a key. The tracker is a plain object so the pure functions below stay unit-testable;
// Overview.qml owns the one timer that lets a surviving release take effect.
var KEY_RELEASE_GRACE_MS = 50
function keyRepeatTracker() { return { pending: {} } }
// True when this press repeats a key already held: Qt says so, or the key's release is pending.
function trackPress(tr, key, qtRepeat) {
    var k = String(key)
    if (tr.pending.hasOwnProperty(k)) { delete tr.pending[k]; return true }
    return !!qtRepeat
}
// Records a real release as pending (true). A release Qt flags as a repeat is ignored (false).
function trackRelease(tr, key, qtRepeat, now) {
    if (qtRepeat) return false
    tr.pending[String(key)] = now
    return true
}
// The keys whose release has outlived the grace (every pending key when `force`), removed from
// the tracker so each takes effect exactly once.
function dueReleases(tr, now, grace, force) {
    var out = []
    for (var k in tr.pending) {
        if (!tr.pending.hasOwnProperty(k)) continue
        if (force || now - tr.pending[k] >= grace) out.push(parseInt(k, 10))
    }
    for (var i = 0; i < out.length; i++) delete tr.pending[String(out[i])]
    return out
}
function hasPendingReleases(tr) {
    for (var k in tr.pending) if (tr.pending.hasOwnProperty(k)) return true
    return false
}
// Milliseconds until the OLDEST pending release is due, or -1 when nothing is pending. A fixed
// grace+5 timer re-arms on every flush and so drifts to whichever key was released MOST recently
// — a second pending release (e.g. Ctrl let go 20ms before Space) would then delay Space's own
// effect well past the grace. Targeting the oldest release instead means the timer always fires
// for the release that has been waiting longest, and every other pending release is still caught
// by the flush at the top of the next press/release (dueReleases returns every key past its own
// grace, not just the oldest).
function nextReleaseDueIn(tr, now, grace) {
    var oldest = -1
    for (var k in tr.pending) {
        if (!tr.pending.hasOwnProperty(k)) continue
        if (oldest === -1 || tr.pending[k] < oldest) oldest = tr.pending[k]
    }
    if (oldest === -1) return -1
    var due = grace - (now - oldest)
    return due < 0 ? 0 : due
}

// ---- Scratchpad (docs/specs/2026-09-12-scratchpad-design.md) ---------------------------
// Hyprland allocates special-workspace ids dynamically (the next free id below -99), so the
// overview never uses the reported id: buildInput() identifies the scratchpad by name and remaps
// it, and its windows, onto this constant. It cannot collide: regular ids are >= 1, -1 is the
// "none" sentinel, Hyprland's special ids are <= -99.
var SCRATCHPAD_ID = -2
var SCRATCHPAD_BARE = "scratchpad"
var SCRATCHPAD_NAME = "special:" + SCRATCHPAD_BARE
function isScratchpad(id) { return id === SCRATCHPAD_ID }
// "Has a workspace": only -1 means none. Replaces every `id >= 0` test that meant that, so
// the scratchpad's negative id is legal wherever a selection or target is checked.
function hasWs(id) { return typeof id === "number" && isFinite(id) && id !== -1 }
// Dispatch target: the scratchpad by name, a normal workspace by id.
function wsSelector(id) { return isScratchpad(id) ? SCRATCHPAD_NAME : (typeof id === "number" && isFinite(id)) ? String(id) : "" }

// Enter on the scratchpad box: bring the scratchpad up on the focused monitor, like SUPER+S —
// but never hide one that is already up. One guarded chunk, reported like the others.
function scratchpadShowLua() {
    return (
        'function()\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local ok, err = pcall(function()\n' +
        '    local ws = hl.get_active_special_workspace()\n' +
        '    if not (ws and ws.name == "' + SCRATCHPAD_NAME + '") then run(hl.dsp.workspace.toggle_special("' + SCRATCHPAD_BARE + '")) end\n' +
        '  end)\n' +
        '  ' + reportLua('show scratchpad') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// Tile click in the scratchpad row: focus raises the special workspace, but a floating
// scratchpad window stays under whichever sibling was last on top — raise it explicitly, by
// address (`alter_zorder` targets a window; `bring_to_top` acts on the active window, which the
// focus above may not have made active yet while the special workspace is still coming up).
function scratchpadFocusLua(addr) {
    return (
        'function()\n' +
        '  local sel = "address:' + addr + '"\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local ok, err = pcall(function()\n' +
        '    run(hl.dsp.focus({ window = sel }))\n' +
        '    run(hl.dsp.window.alter_zorder({ mode = "top", window = sel }))\n' +
        '  end)\n' +
        '  ' + reportLua('focus scratchpad window') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// ---- Workspace lock (docs/specs/2026-09-12-lock-design.md) ---------------------------------
// A selector is a workspace id ("3") or a special workspace name ("special:scratchpad"). It is
// interpolated into Lua, so anything else is refused here, in JavaScript, before it can reach
// a chunk.
// Hyprland parses "007" as workspace 7 (leading zeros stripped), so a hand-edited "007" would
// arm workspace 7 with no badge to show it — numeric selectors must be a canonical decimal.
var LOCK_SELECTOR_RE = /^([1-9]\d*|special:[A-Za-z0-9_-]+)$/
function validLockSelector(sel) { return typeof sel === "string" && LOCK_SELECTOR_RE.test(sel) }

// ---- Share-time reminder frame (docs/specs/2026-09-12-lock-design.md, addendum) --------------
// The cue is four thin layer-shell strips omascape draws at the monitor edges, blanked in every
// capture by a `no_screen_share` layer rule on their namespace. These four functions are the
// whole decision: which workspace a monitor is showing, whether that earns a frame, which raw
// events invalidate the monitor snapshot, and how the configured colour becomes a QML one.

// The selector for the workspace a monitor currently SHOWS, from its `lastIpcObject`: the special
// workspace when one is open, else the active workspace. Hyprland reports
// `specialWorkspace: { id: 0, name: "" }` when none is open (the same "nothing" the
// `activespecialv2>>,,<mon>` payload announces), so the NAME — not the object's presence — is
// what decides. The result is a locks-file selector ("3" / "special:scratchpad"), never the
// dynamic special id. A malformed or missing snapshot yields null and never throws: this runs in
// a binding that re-evaluates on every monitor event, including ones that land before the first
// refresh.
function lockFrameShownSelector(mon) {
    if (!mon || typeof mon !== "object") return null
    var sp = mon.specialWorkspace
    if (sp && typeof sp === "object" && typeof sp.name === "string" && sp.name.length) return sp.name
    var aw = mon.activeWorkspace
    if (aw && typeof aw === "object" && typeof aw.id === "number" && isFinite(aw.id)) return String(aw.id)
    return null
}

// Is a monitor's frame visible? Only while a share is actually running (`locks.sharing`, the
// debounced compositor signal) AND the workspace that monitor is showing is armed. `armed` is the
// array `applyLocksTo` maintains — null while the locks file is still unresolved, which means no
// frame (never guess protection that may not be installed yet).
function lockFrameVisible(sharing, armed, mon) {
    if (sharing !== true || !armed || !armed.length) return false
    var sel = lockFrameShownSelector(mon)
    return sel !== null && armed.indexOf(sel) >= 0
}

// Raw Hyprland events after which a monitor's `lastIpcObject` may be stale, so the shell must ask
// for a fresh one (`Hyprland.refreshMonitors()`). Payloads verified in 0.56.2 source:
//   workspacev2>>id,name                — the focused monitor changed workspace
//   focusedmonv2>>monname,wsid          — focus moved to another monitor
//   activespecialv2>>id,name,monname    — a special workspace opened/closed there ("" id+name = closed)
//   moveworkspacev2>>id,name,monname    — a workspace moved to another monitor
//   monitoraddedv2 / monitorremovedv2   — the set of monitors changed
//   changeworkspaceid                   — a workspace was renumbered (Omarchy's reconcile, or a
//                                         per-monitor Move/Swap here); the monitor showing it
//                                         still reports the old id (the stock bar refreshes too)
//   configreloaded                      — every Lua global (our layer rule included) is gone
// Deliberately NOT the whole event stream: a refresh is an IPC round trip, and window titles,
// focus changes and open/close events cannot move a workspace between monitors.
function lockFrameRefreshEvent(name) {
    return name === "workspacev2" || name === "focusedmonv2" || name === "activespecialv2" ||
           name === "moveworkspacev2" || name === "monitoraddedv2" || name === "monitorremovedv2" ||
           name === "changeworkspaceid" || name === "configreloaded"
}

// The configured colour (Hyprland's `rgb(rrggbb)` / `rgba(rrggbbaa)`, validated by
// LOCK_BORDER_RE) as a QML colour string. The alpha moves from the END to the FRONT: Qt reads
// `#rrggbbaa` as `#aarrggbb`, so `rgba(ff444480)` left as-is would render as a nearly opaque
// near-black instead of a translucent red. Anything else — including an already-QML `#rrggbb` —
// falls back to the default red rather than producing an invalid colour, which QML would resolve
// to black.
function lockColorToQml(hypr) {
    var s = String(hypr === undefined || hypr === null ? "" : hypr)
    if (!LOCK_BORDER_RE.test(s)) return "#ff4444"
    var hex = s.slice(s.indexOf("(") + 1, s.length - 1)
    if (hex.length === 8) return "#" + hex.slice(6, 8) + hex.slice(0, 6)
    return "#" + hex
}

// The logical thickness of a frame strip's SURFACE, given the painted thickness and the monitor's
// scale: the smallest integer at least one logical px larger than the paint whose DEVICE size is a
// whole number. The blanking box a `no_screen_share` layer draws is rasterised from the surface's
// logical geometry × the scale with its origin floored and its size truncated — it covers
// `[floor(start), floor(start) + floor(size))` — so a surface whose device size is fractional is
// always one device line short, and whichever line that is (inner or outer) shows the frame in
// every capture. Snapping the SURFACE (never the paint: `lockBorderSize` is what the user asked
// for) makes the blanked box exactly the surface, with the paint strictly inside it.
// The search stops 12 px out: at that point no scale in practical use has failed to land on a
// whole number, and growing the surface without bound to satisfy an exotic scale would blank far
// more of the screen than the cue occupies. Falling back to `thickness + 1` there costs at most a
// one-device-pixel hairline of the frame colour in a capture, which discloses nothing.
// A scale that is not a positive finite number (a monitor object we never got, a malformed
// snapshot) degrades the same way instead of throwing — this runs in a binding.
function lockFrameSurfaceSize(thickness, scale) {
    var t = (typeof thickness === "number" && isFinite(thickness)) ? Math.max(0, Math.round(thickness)) : 0
    var base = t + 1
    if (typeof scale !== "number" || !isFinite(scale) || scale <= 0) return base
    for (var s = base; s <= t + 12; s++) {
        var d = s * scale
        if (Math.abs(d - Math.round(d)) < 1e-4) return s
    }
    return base
}

// Bump on ANY change to the observer callback's body (including which `kind` values it
// ignores). `_G.omascape_lock` is compositor Lua state that survives a shell restart, and the
// callback lives in a closure owned by the old subscription — `L.sub:is_active()` stays true
// across a restart, so without a version check the install's own idempotence guard
// (`if not (L.sub and L.sub:is_active())`) would keep the STALE callback forever; a shell
// restart alone could never deliver a behaviour change to a running compositor, only a
// `configreloaded` (which drops `_G` entirely) would.
// 3 (share-time reminder border, 2026-09-14 addendum): the callback body changed from calling
// `L.publish()` to calling `L.apply()` (reconcile every window-border rule's enabled state, THEN
// publish) — a running compositor whose callback still only publishes would never toggle a border
// added after it started, so the body change itself had to force the stale callback out, the same
// as the `kind` filter did at version 2.
// 4 (share-state hysteresis, 2026-09-14 round 3): the callback body changed again — it no longer
// applies every edge. It keeps `L.sharing` as the raw counter but drives the cue and the state
// file from `L.effective`, a debounced view of it: a true edge applies at once and cancels any
// pending grace timer, a false edge only arms a `LOCK_SHARE_GRACE_MS` oneshot that turns the cue
// off if no true arrived meanwhile. A compositor still running the v3 callback would keep
// flapping twice a second (see LOCK_SHARE_GRACE_MS below), so the body change had to force the
// stale callback out.
// NOT bumped for round 4 (the window-border rules replaced by the shell's own layer-shell frame):
// the callback body's TEXT is unchanged — it still calls `L.apply()`, which every install
// redefines on the shared `L` table before the version check runs, so a compositor running the v4
// callback picks up the new (publish-only) `L.apply()` the moment the new shell installs. Only a
// change to the callback's own body needs a bump.
var LOCK_OBSERVER_VERSION = 4

// Grace period before a share that stopped signalling is treated as over. Hyprland's
// ScreenshareSession.cpp emits `screenshare.state(true, …)` on every successfully COPIED frame
// and `screenshare.state(false, …)` from a 500 ms timer that fires whenever no frame arrived for
// half a second — so a consumer that pulls frames irregularly (OBS on a mostly static screen)
// makes the compositor emit false/true pairs for the whole recording: measured 20 events in 30 s
// on 2026-09-14, every false run under ~1 s. Applying each edge rewrote the state file twice a
// second, which the shell's FileView dutifully reloaded — flickering the reminder frame and the
// overview's placeholder with it (in round 3 it also toggled `border_size`, relayouting every
// window on the workspace). 3000 ms leaves headroom over the longest measured gap for a fully
// static screen. The trade-off is one-sided: too short means flicker, too long means the frame
// lingers a few seconds after the share really ended — cosmetic only, because the exclusion rules
// are always on and privacy never depends on this signal.
var LOCK_SHARE_GRACE_MS = 3000

// Install the compositor-side lock state: one table in _G, the share observer that publishes 1/0
// to $XDG_RUNTIME_DIR/omascape/share-state, and the `no_screen_share` LAYER rule that blanks the
// reminder frame's own strips in every capture (see the frame-rule block below). No such rule for
// the overview's own namespace: a `no_screen_share` layer renders as an opaque black rect over
// that surface's whole box while mapped (ScreenshareFrame.cpp), which for the overview would mean
// a black rect over the whole screen whenever it is open — and toplevel export of an armed window
// is denied by Hyprland regardless (see lockSyncLua's per-workspace window rules), so the
// overview cannot leak armed pixels without it. The frame's strips are thin edge surfaces, so the
// same blanking is exactly what is wanted there.
// Idempotent: re-running keeps the rules, the subscription and the share counter.
// Dispatched at shell start, on configreloaded (a reload drops every global) and at open().
// The share observer is created FIRST, unconditionally inside the outer pcall, before anything
// touches the filesystem: a broken $XDG_RUNTIME_DIR (or a write/rename failure) must degrade
// only share detection, never the lock itself. Before that, `L.subVer` is checked against
// `LOCK_OBSERVER_VERSION`: a mismatch (nil on an old install, or an older version number) drops
// the existing subscription — even though it is still `is_active()` — so the block below always
// creates a fresh one carrying the current callback (see LOCK_OBSERVER_VERSION above).
// `L.publish` and `L.ensureDir` are defined unconditionally too — the observer's callback closes
// over them. The verify-dir-and-publish step runs in its OWN inner pcall; on failure it is
// re-raised (`error(perr, 0)`) so the outer pcall's own `ok, err` — which reportLua reads —
// carries the filesystem failure while the subscription it already created is left standing on
// `L`, unaffected by the raised error.
// `L.ensureDir()` runs on EVERY install, not only when `L.dir` is nil: `_G.omascape_lock` is
// compositor Lua state that survives a shell restart, so a previous install's `L.dir` can point
// at a runtime directory that no longer exists (removed by a cleaner, or just gone —
// live-confirmed after the user's first manual restart: `L.dir` stayed set to a directory that
// had vanished, and every publish failed with "cannot write share-state" forever, since nothing
// ever re-checked). It probes FIRST (a single `io.open`) and only runs `mkdir -p` — measured at
// ~2.5ms of compositor main-thread time — when the probe fails, so the common case (directory
// already there) costs one file open, not a shell-out, even though it runs on every install
// (including every overview open). `L.publish()` also calls `L.ensureDir()` and retries its own
// `io.open` once if the directory turns out to be gone at share-event time, so a share observed
// between installs recovers immediately instead of failing until the next `configreloaded` or
// `open()`.
// `os.execute`'s return value cannot be trusted here (live-verified on this Hyprland build):
// the compositor reaps the child itself, so Lua never sees an exit status — `os.execute`
// returns nil even when `mkdir -p` succeeded and the directory exists. It is called (only when
// the probe already failed) and its result ignored; the directory is verified directly instead:
// open (and immediately remove) a probe file in it.
function lockInstallLua() {
    return (
        'function()\n' +
        '  local ok, err = pcall(function()\n' +
        '    local L = _G.omascape_lock\n' +
        '    if not L then L = { rules = {}, sharing = 0, effective = false, grace = nil, sub = nil, subVer = nil, dir = nil, frameRule = nil }; _G.omascape_lock = L end\n' +
        // `L.sharing` is the raw balanced counter; `L.effective` is the debounced view of it that
        // the state file follows (see LOCK_SHARE_GRACE_MS). Seeded from the
        // counter — and only when unset — so an install landing on an `_G.omascape_lock` from a
        // pre-hysteresis build starts out agreeing with whatever is actually running, and a later
        // re-install never resets a live `false` grace decision back to `true`.
        '    if L.effective == nil then L.effective = L.sharing > 0 end\n' +
        // Upgrade off round 3: a compositor that has been running since then still holds an
        // `L.borders` table of `omascape-lock-border-<sel>` window rules — possibly enabled — that
        // nothing in round 4 touches any more. This Lua API can disable a rule but never remove
        // one, so without this sweep those rims would keep colouring every window on an armed
        // workspace until the user's next config reload. Disabled once (each guarded on its own:
        // a dead handle must not abort the install) and the table dropped, so a later install has
        // nothing left to do.
        '    if L.borders then\n' +
        '      for _, r in pairs(L.borders) do pcall(function() r:set_enabled(false) end) end\n' +
        '      L.borders = nil\n' +
        '    end\n' +
        '    function L.ensureDir()\n' +
        '      local base = os.getenv("XDG_RUNTIME_DIR"); if not base then error("XDG_RUNTIME_DIR unset", 0) end\n' +
        '      local dir = base .. "/omascape"\n' +
        '      local probe = io.open(dir .. "/.omascape-probe", "w")\n' +
        '      if not probe then\n' +
        '        os.execute("mkdir -p \'" .. dir .. "\'")\n' +
        '        probe = io.open(dir .. "/.omascape-probe", "w")\n' +
        '        if not probe then error("runtime dir unavailable: " .. dir, 0) end\n' +
        '      end\n' +
        '      probe:close(); os.remove(dir .. "/.omascape-probe")\n' +
        '      L.dir = dir\n' +
        '    end\n' +
        '    function L.publish()\n' +
        '      local tmp, dst = L.dir .. "/share-state.tmp", L.dir .. "/share-state"\n' +
        '      local f = io.open(tmp, "w")\n' +
        '      if not f then\n' +
        '        L.ensureDir()\n' +
        '        tmp, dst = L.dir .. "/share-state.tmp", L.dir .. "/share-state"\n' +
        '        f = io.open(tmp, "w")\n' +
        '      end\n' +
        '      if not f then error("cannot write share-state", 0) end\n' +
        '      local w = f:write(L.effective and "1" or "0"); local c = f:close()\n' +
        '      if not w or not c then os.remove(tmp); error("write share-state failed", 0) end\n' +
        '      local rok, rerr = os.rename(tmp, dst)\n' +
        '      if not rok then os.remove(tmp); error("rename share-state: " .. tostring(rerr), 0) end\n' +
        '    end\n' +
        // L.apply() is defined here — before the subVer check and the observer subscription
        // below, which calls it — so a fresh subscription's callback always closes over a
        // fully-defined function (never a stale/partial one from an earlier install). Since round
        // 4 the compositor side has nothing to reconcile on a share edge (the cue is the shell's
        // own layer-shell frame, driven by the published state file), so applying IS publishing.
        // It stays a named function rather than being inlined: the observer callback's body text
        // is what LOCK_OBSERVER_VERSION guards, and keeping the indirection means a future change
        // on this side does not force every running compositor's subscription to be replaced.
        '    function L.apply()\n' +
        '      L.publish()\n' +
        '    end\n' +
        '    if L.subVer ~= ' + LOCK_OBSERVER_VERSION + ' then\n' +
        '      if L.sub then pcall(function() L.sub:remove() end) end\n' +
        '      L.sub = nil\n' +
        '      L.subVer = ' + LOCK_OBSERVER_VERSION + '\n' +
        '    end\n' +
        '    if not (L.sub and L.sub:is_active()) then\n' +
        // Hysteresis (see LOCK_SHARE_GRACE_MS): the ON edge applies at once and cancels any
        // pending off; the OFF edge only arms a oneshot that applies it LOCK_SHARE_GRACE_MS
        // later, and only if the count is still 0 by then. A fresh timer per off-edge, never a
        // re-armed one: probed live on 0.56.2, a oneshot that has already fired cannot be
        // restarted (set_enabled(true)/set_timeout after firing do nothing), while
        // set_enabled(false) BEFORE it fires cancels it for good. The timer callback carries its
        // own pcall + print: it runs on the compositor's clock, outside the pcall below, and
        // L.apply() can raise (a publish failure) — an unguarded error there would surface as a
        // bare Lua error inside the compositor rather than an omascape log line.
        '      L.sub = hl.on("screenshare.state", function(active, kind)\n' +
        '        if kind == 1 then return end\n' +
        '        local sok, serr = pcall(function()\n' +
        '          L.sharing = math.max(0, L.sharing + (active and 1 or -1))\n' +
        '          if L.sharing > 0 then\n' +
        '            if L.grace then pcall(function() L.grace:set_enabled(false) end); L.grace = nil end\n' +
        '            if not L.effective then L.effective = true; L.apply() end\n' +
        // `elseif L.effective`: an off edge while already idle has nothing to turn off, so it
        // arms nothing (a pending grace always implies L.effective == true). If hl.timer is
        // missing or throws, degrade to the immediate off rather than leave L.effective stuck
        // true — stuck, every later ON edge would be a no-op and every OFF edge would throw
        // again, so the rim would stay on every armed workspace until a config reload.
        '          elseif L.effective then\n' +
        '            if L.grace then pcall(function() L.grace:set_enabled(false) end) end\n' +
        '            local tok, t = pcall(function()\n' +
        '              return hl.timer(function()\n' +
        '                L.grace = nil\n' +
        '                local gok, gerr = pcall(function()\n' +
        '                  if L.sharing == 0 and L.effective then L.effective = false; L.apply() end\n' +
        '                end)\n' +
        '                if not gok then print("omascape: share grace timer failed: " .. tostring(gerr)) end\n' +
        '              end, { timeout = ' + LOCK_SHARE_GRACE_MS + ', type = "oneshot" })\n' +
        '            end)\n' +
        '            L.grace = tok and t or nil\n' +
        '            if not L.grace then L.effective = false; L.apply() end\n' +
        '          end\n' +
        '        end)\n' +
        '        if not sok then print("omascape: share observer failed: " .. tostring(serr)) end\n' +
        '      end)\n' +
        '    end\n' +
        // Share-time reminder frame (addendum, round 4): the strips omascape maps at the monitor
        // edges are its own layer surfaces, and this rule is what keeps them out of every capture
        // — a `no_screen_share` LAYER renders as an opaque black rect over that surface's own box
        // while mapped (ScreenshareFrame.cpp), so the frame's four thin strips go black in the
        // recording and the red cue stays purely local. Live-probed 2026-09-14 on the bar's
        // namespace: only that surface's 26 px strip went black (mean 0), the rest of the frame
        // was untouched — per-surface blanking, not a whole-screen blank.
        // Created once and kept on `L` (this Hyprland Lua API can only disable a rule, never
        // remove it, and install runs on every overview open), but re-created after a
        // `configreloaded` like every other rule, since that drops `_G` entirely. A surviving
        // rule that is somehow disabled is re-enabled rather than duplicated: a second rule under
        // the same name would not undo the first. Its own pcall, so a failure here cannot take
        // down the exclusion rules or the share observer — which are the actual protection — and
        // the error is re-raised below into the install's existing report path.
        '    local fok, ferr = pcall(function()\n' +
        '      if L.frameRule then\n' +
        '        local iok, cur = pcall(function() return L.frameRule:is_enabled() end)\n' +
        '        if (not iok) or cur == false then L.frameRule:set_enabled(true) end\n' +
        '      else\n' +
        '        L.frameRule = hl.layer_rule({ name = "omascape-lockframe", match = { namespace = "omascape-lockframe" }, no_screen_share = true })\n' +
        '      end\n' +
        '    end)\n' +
        '    local pok, perr = pcall(function()\n' +
        '      L.ensureDir()\n' +
        '      L.apply()\n' +
        '    end)\n' +
        // Precedence, when both steps failed and there is one `ok, err` to report: the FILESYSTEM
        // wins. A failed layer rule only costs the local cue's blanking (the frame would appear in
        // the capture); a failed ensureDir/publish costs share DETECTION itself, so the frame and
        // the overview's placeholder never appear at all — the bigger failure, and the one whose
        // cause (a broken runtime dir) the user can act on. Each is still reported when it fails
        // alone.
        '    if not pok then error(perr, 0) end\n' +
        '    if not fok then error(ferr, 0) end\n' +
        '  end)\n' +
        '  ' + reportLua('lock install') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// Reconcile the compositor's rule table with the full armed set: create (enabled) or re-enable
// a named rule per armed selector, disable every other rule the table holds. Each step is
// guarded on its own so one failure never leaves another selector unprotected; failures are
// reported once, naming every selector that failed. A failed re-enable drops the dead handle
// from L.rules (rather than leaving it there forever, unusable): the next sync that arms the
// same selector sees no handle and creates a fresh rule instead of retrying a broken one.
// This chunk never publishes the share-state file: a sync never changes `L.sharing` (only the
// observer does), so republishing here would be redundant and — being a filesystem operation —
// could fail for reasons that have nothing to do with rule reconciliation. Folding that failure
// into this chunk's `ok, err` would make "lock sync failed" notifications fire for a stale
// runtime directory even though every rule was reconciled correctly; this chunk's report
// describes rule reconciliation only.
function lockSyncLua(armed) {
    var sels = []
    for (var i = 0; i < (armed || []).length; i++) if (validLockSelector(armed[i])) sels.push('"' + armed[i] + '"')
    return (
        'function()\n' +
        '  local ARMED = {' + sels.join(', ') + '}\n' +
        '  local L = _G.omascape_lock\n' +
        '  local ok, err = L ~= nil, "lock not installed"\n' +
        '  if L then\n' +
        '    local want = {}; for _, sel in ipairs(ARMED) do want[sel] = true end\n' +
        '    local failed = {}\n' +
        '    local function step(sel, f) local sok, serr = pcall(f); if not sok then failed[#failed + 1] = sel .. ": " .. tostring(serr) end end\n' +
        '    for sel in pairs(want) do\n' +
        '      step(sel, function()\n' +
        '        local r = L.rules[sel]\n' +
        '        if not r then\n' +
        '          r = hl.window_rule({ name = "omascape-lock-" .. sel, match = { workspace = sel }, no_screen_share = true, enabled = true })\n' +
        '          L.rules[sel] = r\n' +
        '        else\n' +
        '          local eok, eerr = pcall(function() r:set_enabled(true) end)\n' +
        '          if not eok then L.rules[sel] = nil; error(eerr, 0) end\n' +
        '        end\n' +
        '      end)\n' +
        '    end\n' +
        '    for sel, r in pairs(L.rules) do if not want[sel] then step(sel, function() r:set_enabled(false) end) end end\n' +
        '    ok, err = #failed == 0, table.concat(failed, "; ")\n' +
        '  end\n' +
        '  ' + reportLua('lock sync') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// Parse the locks file. Only the shape { armed: [selector…] } is accepted; every selector is
// validated. Returns { ok, armed } or { ok: false, error }.
function parseLocks(raw) {
    var o
    try { o = JSON.parse(String(raw || "")) } catch (e) { return { ok: false, error: "not JSON" } }
    if (!o || typeof o !== "object" || !Array.isArray(o.armed)) return { ok: false, error: "no armed array" }
    var out = []
    for (var i = 0; i < o.armed.length; i++) {
        if (!validLockSelector(o.armed[i])) return { ok: false, error: "bad selector: " + String(o.armed[i]) }
        if (out.indexOf(o.armed[i]) < 0) out.push(o.armed[i])
    }
    return { ok: true, armed: out }
}

// Reduce a locks-file load result onto the current `armed` value. `status` is "ok" (raw holds
// the file's fresh text), "missing" (the file does not exist: resolves to [] once, on the first
// load only — a later "missing" load, e.g. the user deleted the file, keeps the last valid set)
// or "error:<text>" (any other read/parse failure: keeps the previous value — still null if this
// is the first load — and reports it). Returns { armed, changed, error }: `armed` is the value
// the caller should store, `changed` says whether a `loadedArmed()`-style signal is due, `error`
// is set (a string) when the file should be reported as unreadable/invalid.
function applyLocksTo(current, raw, status) {
    if (status === "missing") {
        if (current === null) return { armed: [], changed: true, error: null }
        return { armed: current, changed: false, error: null }
    }
    if (status !== "ok") {
        var text = status.indexOf("error:") === 0 ? status.slice(6) : status
        return { armed: current, changed: false, error: text }
    }
    var parsed = parseLocks(raw)
    if (!parsed.ok) return { armed: current, changed: false, error: parsed.error }
    // `watchChanges`/an explicit reload() re-emits `loaded` even when the bytes on disk did not
    // change (our own atomic write reads back its own content; a repeated stub `loadArmed` in
    // tests). Comparing here — not just returning `changed: true` on every successful parse —
    // is what stops that echo from re-dispatching a sync (and, via the Overview, re-rebuilding)
    // for every "load" that carries no real change. `current === null` always counts as changed
    // (the first resolution): there is no previous set to compare against.
    return { armed: parsed.armed, changed: current === null || !sameSelectors(current, parsed.armed), error: null }
}

// Same selectors, in the same order — a plain array-of-strings equality used only to decide
// whether a load actually changed anything.
function sameSelectors(a, b) {
    if (a.length !== b.length) return false
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
}

// Toggle `sel` in `armed`. Returns a new array, or `null` when the toggle must be refused
// (armed is unresolved, or the selector fails validation) — the caller treats null as "did
// nothing" and must not sync or write.
function toggleSelector(armed, sel) {
    if (armed === null || !validLockSelector(sel)) return null
    var next = armed.slice(); var i = next.indexOf(sel)
    if (i >= 0) next.splice(i, 1); else next.push(sel)
    return next
}

// One-line, pcall-guarded chunk that shows a Hyprland notification. Every value that reaches
// here (a Quickshell FileView error, a JSON parse error) is untrusted text, so it is truncated
// to a 200-character budget FIRST, on the raw (unescaped) input, and only THEN escaped —
// escaping first and truncating the result would risk slicing a just-introduced `\\` escape
// pair in half, leaving a lone trailing backslash that escapes the chunk's closing quote and
// makes the whole thing unparseable. Escaping itself: backslashes and quotes first (order
// matters — escaping the quote first would double-escape the backslash it just introduced),
// then newlines/tabs flattened to a single space (the chunk itself must stay single-line).
function notifyLua(text) {
    var raw = String(text === undefined || text === null ? "" : text)
    var cut = raw.length > 200
    if (cut) raw = raw.slice(0, 200) + "…"
    var t = raw
        .replace(/\\/g, "\\\\")
        .replace(/"/g, "\\\"")
        .replace(/[\n\r\t]+/g, " ")
    return (
        'function()\n' +
        '  pcall(function() hl.notification.create({ text = "' + t + '", duration = 4000, icon = "error" }) end)\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// The file's new text after setting one key, or "" when the existing text cannot be edited
// safely. The caller writes nothing on "".
//
// An OBJECT root is required -- not merely parseable text, which was the first design and is
// unsafe. Verified against the engine: setting a property on a parsed array is silently dropped
// by stringify (the user presses a key, sees nothing change, and their file is rewritten without
// the setting), on `null` the assignment throws, and on a scalar it is dropped the same way as
// the array.
//
// What this preserves, precisely: unknown keys survive SEMANTICALLY and insertion order survives,
// which is what stops an older build deleting a newer version's setting. It is not a lossless
// editor -- a round trip normalises 9007199254740993 to ...992, 1e400 to null, and collapses
// duplicate keys. That is acceptable for a file holding small numbers, short strings and
// booleans, and is documented rather than hidden.
function configWithKey(rawText, key, value) {
    var text = String(rawText === undefined || rawText === null ? "" : rawText)
                   .replace(/^\s+|\s+$/g, "")
    var obj
    if (text.length === 0) obj = {}
    else {
        try { obj = JSON.parse(text) } catch (e) { return "" }
        if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return ""
    }
    // The contract above is "a non-empty result contains `key` at `value`". Three inputs break
    // it without a naive implementation noticing: on THIS engine, `obj["__proto__"] = v` throws
    // a TypeError outright (the assignment reassigns the prototype rather than setting an own
    // property, and the engine rejects a non-object/non-null target); an `undefined` value is
    // silently dropped by stringify; and a plain `key === "__proto__"` blacklist would still miss
    // that second case. So the assignment is guarded here, and the round trip is checked below --
    // both would otherwise return (or throw past) success-looking text with the change missing,
    // and a caller that trusts a non-empty return would report success on a file that does not
    // contain what the user asked for.
    try { obj[key] = value } catch (e) { return "" }
    var text2 = JSON.stringify(obj, null, 2)
    if (!Object.prototype.hasOwnProperty.call(JSON.parse(text2), key)) return ""
    return text2 + "\n"
}

// ---- per-monitor chunks (docs/specs/2026-11-24-workspace-mode-design.md) ----
// Lua expression: true when the compositor has workspace `ws` (a numeric-id string). A missing
// workspace is nil on Hyprland; the `.id` test also keeps a placeholder table from counting.
function workspaceExistsLua(ws) {
    return '(function() local x = hl.get_workspace(' + ws + ') return x ~= nil and x.id ~= nil end)()'
}

// One atomic chunk that goes to workspace `id` in per-monitor mode, `owner` being the connector
// that owns its block. A workspace that EXISTS is focused wherever it sits, exactly as in global
// mode: it is never pulled across screens, so a guest stays where it was put and a wrong mode
// guess costs nothing. Only one Hyprland has not created yet needs the owner — a workspace is
// created on the focused monitor, so focus goes there first.
function jumpLua(id, owner) {
    var ws = String(parseInt(id, 10))
    var mon = validMonitorName(owner) ? owner : ""
    return (
        'function()\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local ok, err = pcall(function()\n' +
        (mon ? '    if not ' + workspaceExistsLua(ws) + ' then run(hl.dsp.focus({ monitor = "' + mon + '" })) end\n' : '') +
        '    run(hl.dsp.focus({ workspace = "' + ws + '" }))\n' +
        '  end)\n' +
        '  ' + reportLua('jump') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// Wraps a drop's own payload (`payload`: one of the chunks above, or a bare dispatcher value) so
// that a workspace the drop CREATES ends up on the monitor owning its block — Hyprland makes it
// on whichever monitor it likes. One chunk, so the move and the homing cannot be reordered or
// half-applied (ADR-0002). Whether the workspace existed is read BEFORE the payload runs: one
// that was already there is never moved, wherever it sits. `after` is an optional Lua statement
// run only when the workspace was homed (a floating window's exact position, which the transfer
// between monitors shifts). The cursor is put back: workspace.move can warp it.
function homedLua(payload, id, owner, after) {
    var ws = String(parseInt(id, 10))
    if (!validMonitorName(owner) || !(parseInt(id, 10) > 0)) return payload
    return (
        'function()\n' +
        '  ' + dispatchGuardLua() + '\n' +
        '  local existed = ' + workspaceExistsLua(ws) + '\n' +
        '  local cur = hl.get_cursor_pos()\n' +
        '  local p = ' + payload + '\n' +
        '  local ok, err = pcall(function()\n' +
        '    if type(p) == "function" then p() else run(p) end\n' +
        '    if existed then return end\n' +
        '    local w = hl.get_workspace(' + ws + ')\n' +
        '    if not w or not w.monitor or w.monitor.name == "' + owner + '" then return end\n' +
        '    run(hl.dsp.workspace.move({ workspace = "' + ws + '", monitor = "' + owner + '" }))\n' +
        (after ? '    ' + after + '\n' : '') +
        '  end)\n' +
        '  ' + reportLua('home workspace') + '\n' +
        '  ' + restoreCursorLua('cur') + '\n' +
        'end'
    ).replace(/\n\s*/g, ' ')
}

// Lua statement for homedLua's `after`: put floating window `addr` back at global `pos`.
function windowPositionLua(addr, pos) {
    return 'run(hl.dsp.window.move({ x = "' + Math.round(pos.x) + '", y = "' + Math.round(pos.y) +
           '", window = "address:' + addr + '" }))'
}

// Lua statements defining what a per-monitor Move/Swap needs after a workspace changed monitor,
// for use INSIDE the chunk's guarded pcall (they dispatch through run()). Omarchy keeps a
// workspace it moves by hand where it was put and renumbers it into that monitor's block
// (o.workspaces.move_to_monitor); these do the same for the ONE workspace omascape moved:
//
//   adopt(id, mon)  renumber workspace `id` into `mon`'s block — the same slot when free, else
//                   the first free one — and return the id it ends with. With all ten taken it
//                   keeps its id and stays a guest, as Omarchy's does.
//   settle(mon)     Hyprland fills the gap a visible workspace leaves with any workspace it
//                   finds, or a fresh one under the lowest free number — someone else's. Put the
//                   monitor back on the lowest of its own, or its first. True when it had to.
//
// Deliberately not o.workspaces.reconcile(): that is Omarchy's whole-desktop pass, which sends a
// workspace moved into a FULL block straight back, relocates unrelated guests, and discards its
// dispatch results (two reviews, 2026-11-28). Omarchy's own move is not reachable either — it
// acts on the focused workspace only and its helpers are local. `blocks` is baked in from
// blockByMon, so the chunk needs nothing of Omarchy's at run time. No `//`: LuaJIT has none.
function adoptLua(blockByMon) {
    var rows = []
    for (var k in blockByMon)
        if (blockByMon.hasOwnProperty(k)) rows.push('["' + k + '"] = ' + blockByMon[k])
    rows.sort()
    return (
        'local blocks = { ' + rows.join(', ') + ' }\n' +
        'local function has(id) local x = hl.get_workspace(id) return x ~= nil and x.id ~= nil end\n' +
        'local function blk(id) return math.floor((id - 1) / ' + SLOTS + ') end\n' +
        'local function adopt(id, mon)\n' +
        '  local b = blocks[mon]\n' +
        '  if b == nil or blk(id) == b then return id end\n' +
        '  local to = b * ' + SLOTS + ' + (id - 1) % ' + SLOTS + ' + 1\n' +
        '  if has(to) then\n' +
        '    to = nil\n' +
        '    for s = 1, ' + SLOTS + ' do\n' +
        '      if not has(b * ' + SLOTS + ' + s) then to = b * ' + SLOTS + ' + s break end\n' +
        '    end\n' +
        '  end\n' +
        '  if not to then return id end\n' +
        '  run(hl.dsp.workspace.change_id({ workspace = tostring(id), id = to }))\n' +
        '  return to\n' +
        'end\n' +
        'local function settle(mon)\n' +
        '  local b, m = blocks[mon], hl.get_monitor(mon)\n' +
        '  local a = m and m.active_workspace\n' +
        '  if b == nil or not a or not a.id or a.id < 1 or a.special or blk(a.id) == b then return false end\n' +
        '  local owned = false\n' +
        '  for _, ob in pairs(blocks) do if ob == blk(a.id) then owned = true end end\n' +
        '  if not owned then return false end\n' +
        '  local home = nil\n' +
        '  for _, w in ipairs(hl.get_workspaces()) do\n' +
        '    if w.id and w.id > 0 and not w.special and blk(w.id) == b and w.monitor and w.monitor.name == mon\n' +
        '       and (not home or w.id < home) then home = w.id end\n' +
        '  end\n' +
        '  run(hl.dsp.focus({ monitor = mon }))\n' +
        '  run(hl.dsp.focus({ workspace = tostring(home or (b * ' + SLOTS + ' + 1)) }))\n' +
        '  return true\n' +
        'end'
    )
}
