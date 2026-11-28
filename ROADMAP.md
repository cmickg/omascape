# Omascape — roadmap / next steps

**Status:** **v2 shipped (2026-09-09).** Overlay on SUPER+TAB; per-monitor rows; **live window
thumbnails** (Quickshell `ScreencopyView`); **drag-and-drop of windows between workspaces**
(silent move); number/arrow/Enter selection; click-to-focus / middle-click-close. Coordinate
math + reconcile in a unit-tested `logic.js` (Tier 1 CI); Tier 2 nested-Hyprland integration.
Maintained as a standalone public repo (`Mindful-Stack/omascape`). See `DESIGN.md` (what/why),
`docs/specs/` + `docs/plans/` (the v2 design + build), and `PLAN.md` (v1 build log). Window
states (2026-09-10): fullscreen windows drawn in their recovered slot with an un-fullscreen
badge; floating tiles stack above tiled. Hardening (2026-09-10, review follow-up): atomic
floating move, guarded chunk cleanup + error reporting, dwindle guard, event-flood-safe
refresh, selection by workspace id, Lua behaviour suite in CI. Find (2026-09-11): type-ahead
fuzzy window search, see docs/specs/2026-09-11-find-design.md. Scratchpad row (2026-09-12):
Ctrl+S shows special:scratchpad as a trailing row, see docs/specs/2026-09-12-scratchpad-design.md.
Workspace lock (2026-09-12): Ctrl+L arms a workspace's windows black in every screen capture,
see docs/specs/2026-09-12-lock-design.md. Actions (2026-09-17): a single target rule, a
Tab-driven window cursor, Ctrl+W, and a right-click context menu (Close, Float/Tile,
Fullscreen/Exit, Lock/Unlock, Move/Swap monitors, Close all windows), plus a two-tier `?` hint
row, see docs/specs/2026-09-15-actions-design.md. Ctrl+W on a workspace holding exactly one
window closes it without stepping into the tile first (2026-09-18); above one window it stays
inert rather than escalating to Close all.

## Next steps

### 1. Verify when docked (not yet tested — no external display at build time) — omascape#40
- [ ] Overlay opens on the **focused** monitor, not always the primary
      (`focusedScreen()` matches `Hyprland.focusedMonitor.name` → `Quickshell.screens`).
- [ ] Two-row layout renders: laptop `eDP-1` (1–5) and external `HDMI-A-1` (6–10),
      grouped by each workspace's `.monitor`; collapses to one row when undocked.
- [ ] Window mini-map coordinates are correct on the **external** monitor too (the
      origin/scale conversion was only checked on `eDP-1`, origin `(0,1440)` scale `1.25`).

### 2. v2 — both-screens rendering with dimming (the original idea)
Currently a single overlay on the active monitor shows every monitor's workspaces as
stacked rows. v2: render the overlay on **every** screen at once, each screen showing its
own workspaces prominent and the **other** monitor's section **dimmed**. Likely a
`Variants`/per-screen `PanelWindow` keyed on `Quickshell.screens`.

### 3. ~~v2 — live window thumbnails (screencopy)~~ ✅ done (2026-09-09)
Real scaled window pixels via Quickshell `ScreencopyView`, captures only while open. The
toplevel-export path cooperates with Quickshell on Hyprland 0.56.2 — verified live across all
cases: occluded, **cross-output** (a window on another monitor renders live), and **hidden
workspaces** (a workspace not shown on any monitor still captures — case B confirmed). So
`capMode` stays `live` everywhere; the icon fallback remains for windows without a handle.

### 4. ~~v2 — drag-and-drop between workspaces~~ ✅ done (2026-09-09)
Drag a window tile onto another workspace box → `hl.dsp.window.move(follow=false)` (silent).
Overview stays open; post-move `refreshToplevels()` reconcile with bounded recovery.

### 5. Polish / accuracy
- [ ] Better app-icon resolution: current is `Quickshell.iconPath(class.toLowerCase())`
      with a letter fallback; reverse-DNS or mismatched classes fall back to a letter.
      Improve with `DesktopEntries` heuristic lookup or a class→icon map.
- [x] Subtract each monitor's reserved bar area (`monitor.reserved`) — done: the v2 usable-rect
      model maps against `monitor size − reserved`.

### 6. ~~Extract to a standalone repo~~ ✅ done
Extracted from the author's dotfiles into `Mindful-Stack/omascape` (2026-09-07). Installed
per-machine with `omarchy plugin add https://github.com/Mindful-Stack/omascape.git --enable`
and updated with `omarchy plugin update se.mindfulstack.omascape`. See `README.md` for the
consumer-side install + SUPER+TAB bind.

### 7. ~~Find — type-ahead window search~~ ✅ done (2026-09-11)
Type any letter to fuzzy-filter windows by class and title; see
`docs/specs/2026-09-11-find-design.md`.

### 8. ~~Scratchpad row~~ ✅ done (2026-09-12)
`Ctrl+S` shows `special:scratchpad` as a trailing row; see
`docs/specs/2026-09-12-scratchpad-design.md`.

### 9. ~~Workspace lock~~ ✅ done (2026-09-12)
`Ctrl+L` arms the selected workspace for screen sharing; see
`docs/specs/2026-09-12-lock-design.md`.

### 10. ~~Actions: target, cursor, close, menu~~ ✅ done (2026-09-17), two things unverified
Tab cursor, Ctrl+W, right-click menu (window and workspace actions); see
`docs/specs/2026-09-15-actions-design.md`. Left open, both requiring a check this single-monitor
dev machine cannot do:
- [ ] Move/Swap between monitors, on a real two-monitor rig — the code follows
      `CWorkspacePlacementController` as read from the 0.56.2 source, but the live probe has one
      monitor and skipped both cases by design.
- [ ] Whether `hl.get_workspace()` accepts the `special:…` name form, which Close all on the
      scratchpad row depends on — unprobed; if it's rejected, that row closes nothing and reports
      "workspace not found" instead of silently doing the wrong thing.

### 11. ~~Card presence: screen margin and elevation~~ ✅ done (2026-09-18)
`Logic.screenMargin` (5%, floored at 16) replaces two drifted absolute constants; card border
and a deeper shadow. Fixes a grid that sat 10 px from the edge on a 1920-logical screen (a 4K
panel at 2x) — reported by a tester, never visible on the author's 2048-logical one, where
`maxCellW` clamps first. See `docs/specs/2026-09-18-card-presence-design.md`. The border and
shadow are **unswept by eye** as of this entry.

### 12. ~~Bar-attached drop-down~~ ✅ done (2026-09-19)
Anchor the card to the picker's own screen's reserved top strip instead of centring it, so it
hangs off the bar. Opt-in via a config key (`anchor: "bar"`, alongside `scrim`/`hint`/`motion`);
centred stays the default. See `docs/specs/2026-09-19-bar-dropdown-design.md` and
`docs/plans/2026-09-19-bar-dropdown.md`.

The earlier prototype (branch `dropdown`, `fd6fbe4`, recorded in this entry until now) is
superseded, not extended — it kept the card centred and inset with three cover-up strips faking
square top corners, and used a scale entrance. The shipped version instead attaches the card
directly under the bar (no strips, genuinely square top corners by construction), drops it in
with a staggered per-row entrance, and resolves the reservation through the picker's own
`targetScreen` — captured once at `open()` — rather than live focus, so a focus change to another
monitor can't re-anchor or resize an open picker underneath the user.

### 13. ~~Activate: select first, enter second~~ ✅ done (2026-09-19)
`activate` config key: `"enter"` (default, unchanged) jumps/focuses immediately; `"select"`
makes a digit or a click select instead, committed with `Enter`, the same digit again, or a
double-click; see `docs/specs/2026-09-18-activate-select-design.md`.

### 14. Shove — specced and reviewed, not built
`Shift`+arrow takes the target one container in that direction: a window to the neighbouring
workspace, a workspace to the neighbouring monitor. `docs/specs/2026-09-18-shove-design.md` is
finished and review-hardened (branch name reserved: `shove`); no plan and no code exist, and the
vocabulary node records it as "one word that is not behaviour yet". Parked 2026-09-18 to do card
presence first. **Blocked on one compositor probe before the swap chunk can be written:** how a
Lua chunk retargets a *specific monitor* to a workspace. `tests/lua/mock_hl.lua` models only the
dispatchers existing chunks use, and none switches a monitor's active workspace. The spec names a
fallback that uses only proven dispatchers (focus a window that landed on the destination; focus
carries the workspace on 0.56.2). Run the probe under `tests/integration/` first. Two decisions in
that spec were made against the obvious reading and must not be "simplified" back: same-monitor
Shift+arrow swaps workspace *contents* (accepted as the risky half although
`docs/roadmap-v3-ideas.md` parks reordering as fragile), and the rule branches on where the arrow
*lands*, never on which arrow was pressed, because direction-keyed rules are dead for
single-monitor users.

### 15. Unknown-monitor hotplug — deferred bug (2026-09-18) — capture alongside omascape#40
Plugging in a monitor that has no entry in the user's Hyprland monitor config makes the overview
misbehave. The symptom has not been captured and the cause not isolated; it may be that machine's
monitor setup rather than an omascape bug, so it is parked, not triaged. When work next touches
monitor enumeration, `focusedScreen()` or the per-monitor rows, capture the concrete symptom and
`hyprctl monitors -j` for the unconfigured display before designing. Related: item 1 (the docked
layout has never been verified either).

### 16. ~~Proportional spacing~~ ✅ done (2026-09-20)
The gap between tiles is 4% of the tile width, each edge carries one gap, and the tiles take
the rest — so a 2560- or 3840-logical screen fills instead of centring a 1916 px row with 4 px
gaps in it. `maxCellW` is a sanity cap at 800 now. Cells grow 380 → 386 on a 2048 laptop in
bar mode to pay for the gap. See `docs/specs/2026-09-20-proportional-spacing-design.md`.
Swept by eye on both of the author's screens 2026-09-21: the spec's 0.08 read too wide, and
so did 0.06; production is 0.04 (laptop 386 / 15, external 483 / 19). Still open: whether the top padding should
follow the gap, and whether the 15 px drag dead-band between tiles bites in use.

### 17. Bar button
A bar-widget that toggles the overview, right after the workspaces by default; the shell owns
placement. The enable coupling (removing the button disables the plugin) is accepted: the
blanking survives, and the reminder frame and SUPER+TAB return on re-enable. See
`docs/specs/2026-09-24-bar-icon-design.md` and ADR-0011.

Further afield, `docs/roadmap-v3-ideas.md` holds the research-backed v3 wishlist, including an
"explicitly avoid" list of other overviews' scars.

### 18. Global and per-monitor workspace numbering — built (2026-11-24), per-monitor unverified on hardware

Spec: `docs/specs/2026-11-24-workspace-mode-design.md`; decision: ADR-0012. Omascape follows
Omarchy 4.5's per-monitor workspaces or the old global 1–10, detected (`workspaceMode: "auto"`)
or set outright. Open:

- **Hardware check in per-monitor mode** — the four items under "What is not verified" in the
  spec. The maintainer's desktop runs global workspaces, so this needs a per-monitor machine.
- **Locks do not follow renumbering.** A lock is a window rule on a workspace id; Omarchy's
  reconcile on hotplug, and Move/Swap in per-monitor mode, renumber workspaces and leave the rule
  behind. Predates this work on any 4.5 desktop.
- **Read Omarchy's own mode signal** once a toggle is merged upstream (omacom/omarchy#16213,
  #17868, #18031 are open); `auto` already honours both proposed files.

## Maintenance gotchas (verified in-session)
- **Editing `Overview.qml` requires `omarchy restart shell`** — `omarchy-shell shell
  rescanPlugins` reloads the registry but NOT the live QML component.
- New plugins default **disabled** — `omarchy plugin enable se.mindfulstack.omascape` (stored
  in `shell.json` `bar.layout` since the bar button; older installs have a `plugins[]` entry
  instead).
- `omarchy plugin add` clones into `~/.config/omarchy/plugins/<manifest id>/`, i.e.
  `se.mindfulstack.omascape/` — the folder is named after the manifest `id`, not the repo.
- SUPER+TAB toggles open AND close even under the overlay's exclusive keyboard focus
  (Hyprland forwards configured keybinds over the layer); bare keys still reach the overlay.
- **Every compositor operation is one atomic Lua chunk** (`logic.js`: `tiledInsertLua`,
  `floatingMoveLua`, `unfullscreenLua`) — kept on its own merits, not because of `keepLoaded`.
  Chunk failures are printed to the Hyprland log (`[Lua] omascape: … failed: …`) and shown as a
  notification. `manifest.json` sets `keepLoaded: true` (the exit fade needs the component
  alive after `close()`, and the reconcile tail that clears optimistic display state can then
  finish too; no compositor operation depends on it — each is a single atomic chunk), so
  cross-summon state now exists: `tilesModel`/`boxesModel` and the
  Flickable's scroll position survive between summons. `open()` reconciles it — `rebuild()`
  re-derives the models from fresh compositor data, and the scroll position is reset to
  `(0, 0)` so a kept-loaded offset never leaks into the next summon.
- **`hl.dispatch` never raises** (0.56.2 `hlDispatch`): a failed dispatcher returns
  `{ ok = false, error = … }`. Every chunk defines `run(d)` that raises on that inside its pcall;
  dispatch a guarded step through `run(`, never bare `hl.dispatch(` (the shape test enforces it).
- `tests/lua-check.sh` runs the generated chunks against a mock `hl` (`tests/lua/`); a new
  dispatcher used by a chunk must be added to the mock, never stubbed as a no-op.
- Coalesced refresh: an event while the settle timer runs *owes* a refresh on the next tick.
  Never skip it — a request already in flight cannot contain the change the event announces
  (the nested-compositor un-fullscreen case catches this).
- **Every new compositor chunk must raise the count guard in `tests/lua-check.sh`** (currently 24)
  — it fails the build if fewer chunks than expected parse, which is the only thing standing
  between a chunk that silently failed to generate and a green test run.
- **Right-button presses must stay out of the drag release path.** `onReleased` submits a drop or
  a click only for `Qt.LeftButton`; treating every non-middle release as a possible drop (the
  pre-actions behaviour) would let a right release during a left drag submit a drop instead of
  opening a menu.
- **A mock that doesn't reproduce the side effect a chunk exists to undo can't test that chunk's
  ordering.** The Lua mock's `window.float` was extended to actually move the active window onto
  the floated window, because `restoreFocusLua`'s whole job is moving focus back — a mock that
  leaves focus alone gives the ordering nothing to restore and nothing to fail on if it breaks.
