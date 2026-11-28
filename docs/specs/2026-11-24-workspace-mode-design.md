# Omascape — global and per-monitor workspace numbering (design)

Date: 2026-11-24 · Target: Omarchy 4.5.0 (and the unreleased `quattro` branch), Hyprland 0.56.2,
Quickshell 0.3.1.
Status: **built**, Tier 1 green. **Not yet verified on hardware in per-monitor mode** — the
maintainer's desktop runs global workspaces; see "What is not verified".

## Problem

Omarchy 4.5 gives every monitor its own workspaces 1–10 (`default/hypr/monitor-workspaces.lua`).
Hyprland's ids stay global: each physical monitor owns a *block* of ten — block 0 is ids 1–10,
block 1 is 11–20 — and `SUPER+3` means "slot 3 of the focused monitor's block". Omarchy keeps a
block registry in a state file, one line per monitor ever seen:

    block<TAB>connector-or-empty<TAB>make model serial

Omascape assumed one global 1–10. On a per-monitor desktop the second screen's boxes read 11, 12,
…, every padded well landed in the first screen's group, and the digit keys only reached block 0.

The first fix (omascape#58 as submitted) switched to per-monitor behaviour whenever the registry
named a connected monitor. That is not what the registry means.

## The registry is not a mode

4.5.0 ships no switch, so users who want global workspaces stub `o.workspaces.reconcile` and
rebind `SUPER+N` to plain `hl.dsp.focus`. The module is still loaded and the registry still
exists and still names the connected monitors. Measured on the maintainer's desktop, 2026-11-24:

    registry:    0  eDP-1   …        1  HDMI-A-1   …
    compositor:  workspaces 1–5 on HDMI-A-1, 6–10 on eDP-1 (pinned by workspace rules)

Read as per-monitor, that desktop got ten phantom wells (ids 11–20) on HDMI-A-1 labelled
`1 2 3 4 5 1 2 3 4 5 6 7 8 9 0`, digit keys that created workspace 11, and — because the first
fix jumped through `o.workspaces.focus(slot, owner)`, whose `reclaim` moves a workspace onto the
named monitor — a click on workspace 1 dragged it and its windows to the laptop panel. A drop
onto workspace 1–5 did the same through the post-drop "home" chunk.

The three open upstream toggle proposals leave the registry in place when switched to global too:

| Proposal | Global is signalled by | Registry when global |
| --- | --- | --- |
| omacom/omarchy#16213, #17868, and the `omarchy-classic-workspaces` plugin | `$XDG_STATE_HOME/omarchy/toggles/no-monitor-workspaces` exists | kept, frozen |
| omacom/omarchy#18031 | `$XDG_STATE_HOME/omarchy/monitors/global-workspaces` contains `1` | kept |

None is merged. And on `quattro` the registry itself has moved, from
`$XDG_STATE_HOME/omarchy/monitor-workspaces` to `$XDG_STATE_HOME/omarchy/monitors/workspaces`
(migration `1793461630.sh` moves the old file).

## Design

### One mode switch: `blockByMon`

`Logic.effectiveBlocks(setting, blocks, connected, signals, workspaces)` returns the connector →
block map omascape acts on, or `{}` for global numbering. Everything else — labels, padding,
digit keys, jump, drops, Move/Swap — reads only that map, so there is exactly one place the mode
is decided, and it is decided inside `buildInput()` against the same compositor snapshot the
layout is built from.

`workspaceMode` in `omascape.json` is `"auto"` (default), `"global"` or `"per-monitor"`.

- **`"global"`** — `{}`, always.
- **`"per-monitor"`** — the registry narrowed to connected monitors, no further checks. Still
  `{}` when the registry names none of them: there is nothing to number by.
- **`"auto"`** — per-monitor only when **all** of these hold:
  1. the registry names at least one connected monitor;
  2. neither upstream "global" signal is present;
  3. nothing contradicts the registry: no workspace, **empty or not**, sits on one connected,
     registered monitor while its block belongs to a **different** connected monitor;
  4. something confirms it: every connected, registered monitor whose block is not the first has
     at least one workspace of its **own** block on it.

Checks 3 and 4 read the compositor instead of a file. Under Omarchy's own reconcile a workspace
on the wrong monitor is renumbered into its host's block or sent home, and every monitor is
parked on a workspace of its own block; under a global layout pinned by rules the first is the
normal state and the second never happens (ids 11 and up). What does not count, each deliberate:

- A workspace whose block **no connected monitor** owns is not a contradiction — that is a real
  guest, left by an unplugged screen.
- A workspace on a monitor the registry does not name yet — a hotplug in flight.
- A workspace Hyprland reports on no known monitor, which `buildInput()` files under the focused
  one (`homeless`): it says nothing about where it is.
- Block 0 needs no confirmation: with only that monitor connected, the two modes produce the same
  numbers.

**Why check 4 exists, and why empty workspaces count.** The first version of this design had
only check 3, and only for *occupied* workspaces. Two independent reviews (2026-11-28) showed it
reading ordinary global desktops as per-monitor:

- *Lid shut.* Only the external screen is connected and the registry gives it block 1. It shows
  global 1–10, all in block 0, whose owner is unplugged — so nothing contradicts. Twenty wells,
  and the `1` key created workspace 11. Only the missing confirmation tells this from a
  per-monitor desktop.
- *A screen with no windows.* The measured desktop with nothing on 1–5, or the usual 1–5 laptop /
  6–10 external split with the external screen empty. The only evidence is an empty workspace.
  An empty workspace that *exists* is one a monitor is showing or a rule keeps alive; Hyprland
  destroys the rest.

Known false negatives, both answered "global" — the mode in which omascape does nothing new:

- Omarchy leaves a guest in place when the destination block is full (all ten slots used). With
  its owner still connected, check 3 reads that as global until the guest is moved or closed.
- Between a hotplug and Omarchy's reconcile a new monitor sits on an empty low-numbered workspace.

Known false positive: a global desktop that uses workspace ids above 10 and happens to have one
in each non-first monitor's block with nothing contradicting. `"global"` and `"per-monitor"`
exist for these.

### Reading Omarchy's state: `OmascapeWorkspaces.qml`

A read-only component, on the `OmascapeLocks.qml` pattern so the offscreen fixture can replace it
wholesale. Four `FileView`s: both registry paths (the `quattro` path wins whenever it loads at
all — an old file beside it is one nothing updates) and both global signals. It exposes `blocks`,
`global`, `changed()` and `refresh()`.

`FileView` watches a file's parent directory, and never attaches if that directory does not exist
at creation — true of `monitors/` on 4.5.0 and of `toggles/` until a toggle is used. So `open()`
calls `refresh()` every time, and `changed()` rebuilds an open overview: the compositor events of
a hotplug can all land before Omarchy rewrites the registry.

`Logic.parseBlocks` is as strict as the Lua that writes the file (`^(%d+)\t([^\t]*)\t(.+)$`).

### Omascape never moves a workspace that already exists

This is the rule that makes a wrong mode guess cosmetic rather than destructive.

- **Jump** — a workspace that exists is focused where it sits, with the same `hl.dsp.focus` as
  global mode. Only a workspace Hyprland has not created needs its owner: `Logic.jumpLua` focuses
  the owning monitor first, because a workspace is created on the focused monitor. It does not
  call `o.workspaces.focus`: that reclaims, and it would make every jump depend on an Omarchy
  internal that cannot report failure (ADR-0002).
- **Drop** — `Logic.homedLua` wraps the drop's own payload in one chunk. It reads whether the
  target workspace exists **before** running the payload, and afterwards moves the workspace to
  its owner only if the drop created it. A floating window is positioned again after that move,
  since a transfer between monitors shifts it. One dispatch, so the two steps cannot be reordered.
- In global mode both are bypassed entirely: `ownerOf()` is `""`, the payload goes out untouched.

### Labels and guests

A box is labelled by its slot within its block. A *guest* — a workspace on a monitor that has a
block of its own, in some other block — keeps its global id instead, because its slot number
would duplicate the label of the host's own workspace (`Logic.isGuest`, `Logic.workspaceLabel`).
Padding is `1..N` per registered monitor, capped at one block.

### Digit keys

`Logic.digitBase` is the focused monitor's block start. A focused monitor the registry does not
name falls back to the block of the workspace it is showing — the stock bar's own rule — not to
block 0. The select-mode latch is a key code, and a key only means the same workspace while the
same monitor has focus, so the latch is dropped when the base changes between presses.

### Move and Swap

In per-monitor mode `workspaceMoveLua` / `workspaceSwapLua` renumber the workspace they moved,
inside the same guarded span as the move (`Logic.adoptLua`):

- **adopt** — the moved workspace is renumbered into the block of the monitor it is now on, under
  the same slot when that id is free and the first free one otherwise. With all ten taken it keeps
  its id and stays a guest, labelled by that id.
- **settle** — Hyprland fills the gap a *visible* workspace leaves with any workspace it finds or
  a fresh one under the lowest free number, which is another screen's. The monitor it left is put
  back on the lowest workspace of its own block, or its first. Focus then goes back to the moved
  workspace if it had it, else to the monitor that had it.
- **Swap** between the same slot of two blocks (1 and 11, the usual case) exchanges the two ids
  through a spare one, so each screen keeps the number it showed. Anything else is two adoptions.

This mirrors what Omarchy's own `o.workspaces.move_to_monitor` does for the focused workspace
(its `adopt` and `settle`). It deliberately calls nothing of Omarchy's:

- `move_to_monitor` acts on the focused workspace only, and its helpers are file-local.
- `o.workspaces.reconcile()` — what the first version called — is a whole-desktop pass. Traced
  against the installed 4.5.0 module by two reviews: it sends a workspace moved into a **full**
  block straight back; it relocates unrelated guests elsewhere on the desktop; it discards its
  dispatch results, so nothing can be reported (ADR-0002); and a same-slot swap came out as
  1 → 13.

The block map is baked into the chunk from `blockByMon`, so the chunk reads nothing of Omarchy's
at run time. One thing is not mirrored: Omarchy clears its private "merged from an unplugged
monitor" record when its own move runs, and omascape cannot reach it. After omascape renumbers
such a workspace the record points at an id that no longer exists, and Omarchy's restore skips
it — the workspace stays where the user put it. Only a merged workspace moved into a full block
(not renumbered) keeps a live record and returns when its monitor is plugged back in.

A renumber emits `changeworkspaceid`; `Logic.lockFrameRefreshEvent` includes it, because the
monitor showing that workspace otherwise keeps reporting the old id.

## What is not covered

- **Locks follow ids, and Omarchy renumbers.** A lock is a window rule on a workspace selector
  (`"13"`). Any renumbering — Omarchy's reconcile on hotplug, or Move/Swap above — leaves the rule
  on the old id. This predates this work on any 4.5 desktop; it is not fixed here.
- The second state file (`workspaces-merged`) is not read. Merged workspaces are renumbered into
  the host's block and need no special treatment; the stock bar does not read it either.

## What is not verified

Tier 1 covers the mode decision, parsing, labels, digit base, every new chunk's behaviour against
the mock (`tests/lua/tst_chunks.lua`) and the QML wiring (`tests/ui/permonitor.qml`). Not run on a
real compositor in per-monitor mode:

- which monitor Hyprland creates a workspace on when a window is moved to a missing id, and that
  the homing move then leaves focus and the shown workspaces alone;
- that a floating window's second positioning lands where the drop put it;
- `hl.dsp.workspace.change_id` from a dispatched chunk, after Move and after Swap, including
  the three-step exchange through a spare id, and which workspace Hyprland fills a vacated
  monitor with (what `settle` then corrects);
- `FileView` on a path whose directory appears later.

## Tests

- `tests/tst_layout.qml` — `parseBlocks`, `effectiveBlocks` (including the measured global
  layout), `isGuest`, `workspaceLabel`, `digitBase`, block boundaries, chunk builders.
- `tests/lua/tst_chunks.lua` — `JUMP`, `HOMED_MOVE`, `HOMED_FLOAT`, `WS_MOVE_PM`, `WS_SWAP_PM`.
- `tests/ui/permonitor.qml` — detection, live re-detection, digits, latch, jumps, drops, Move/Swap.
