---
title: "ADR-0012: Workspace numbering is detected, and an existing workspace is never moved"
description: "Omarchy 4.5 numbers workspaces per monitor with no mode switch, and its block registry exists on global desktops too; omascape decides the mode in one function against the live layout, takes an override, and never relocates an existing workspace, so a wrong guess is cosmetic."
tags: [adr, architecture, compositor, javascript, domain]
status: proposed
date: 2026-11-24
deciders: [Daniel Thyselius]
confidence: medium
---

# ADR-0012: Workspace numbering is detected, and an existing workspace is never moved

## Status

Proposed 2026-11-24, awaiting ratification. The two choices it rests on — detect with
safeguards rather than default to global, and renumber through Omarchy after Move/Swap — were made
by Daniel Thyselius on 2026-11-24. Design and evidence: `docs/specs/2026-11-24-workspace-mode-design.md`.
First dependent code: `Logic.effectiveBlocks`, `OmascapeWorkspaces.qml`, `buildInput()` in
`Overview.qml`.

## Context

Omarchy 4.5 gives each monitor its own workspaces 1–10 by assigning it a block of ten global
Hyprland ids, and records connector → block in a state file. Omascape must label, pad and address
workspaces the way the user's desktop does, in either numbering.

Omarchy 4.5.0 has no switch for this and nothing queryable that says which numbering is in use.
Users who keep global workspaces do it by stubbing Omarchy's reconcile; the registry file is
still written and still names the connected monitors. Three competing toggle proposals are open
upstream and none is merged; the registry path has already moved on the unreleased branch.

A first implementation treated "the registry names a connected monitor" as the mode. On a global
desktop that mislabelled the grid and — because it jumped through Omarchy's reclaiming focus and
"homed" workspaces after a drop — moved users' workspaces between screens.

## Considered options

- **Trust the registry.** Simple, and wrong on every global desktop, today and under each
  upstream proposal.
- **Default to global until Omarchy ships a signal.** Never wrong destructively, but every user of
  stock 4.5 — the majority — has to find and set a config key to get correct numbering.
- **Detect, with an override, and make a wrong guess harmless.** Read the registry, honour the
  upstream signals that exist as proposals, and check the registry against where workspaces
  actually sit.

## Decision

**The mode is one value, decided in one place.** `Logic.effectiveBlocks` returns the connector →
block map for the connected monitors, or `{}` for global numbering. Every numbering-dependent
site reads only that map. It is computed in `buildInput()` from the same snapshot as the layout.

**`workspaceMode` is `"auto"`, `"global"` or `"per-monitor"`.** An explicit value always wins.
`"auto"` is per-monitor only when the registry names a connected monitor, no upstream "global"
signal is present, no workspace (empty or not) sits on one registered, connected monitor while
its block belongs to another, and every such monitor past the first block has a workspace of its
own block on it. A contradiction alone is not enough: a lone external screen showing 1–10 has
none.

**Omascape never moves a workspace that already exists.** A jump focuses an existing workspace
where it sits; only a workspace Hyprland has not created is opened on its owning monitor. A drop
moves a workspace to its owner only if that drop created it, decided inside the same chunk as the
move. Omarchy's `o.workspaces.focus` is not used.

**Move and Swap renumber the workspace they moved, and only that one.** In per-monitor mode the
chunk adopts it into its new monitor's block and puts the monitor it left back on a workspace of
its own, through guarded dispatches (ADR-0002). It does not call `o.workspaces.reconcile()`:
that pass undoes a move into a full block, relocates unrelated guests and reports nothing.

## Consequences

- A wrong `"auto"` guess never relocates a workspace that exists. Read wrongly as per-monitor
  it still costs labels, well placement and where the digit keys point (they can create 11+),
  which is why `"auto"` wants confirmation and answers "global" when in doubt.
- New code that depends on numbering takes `blockByMon` (or `Logic.perMonitor(blockByMon)`); it
  must not read the registry, the config key or Omarchy's files directly.
- New chunks that touch a workspace in per-monitor mode must preserve the "existing workspaces
  stay put" rule, and are bound by ADR-0002 like any other chunk.
- Omascape depends on two Omarchy internals, the registry's line format and its two paths, and
  on Omarchy's numbering rules (ten ids per block, same slot when free), which the Move/Swap
  chunks reproduce. The files are read defensively — a missing file or an unparsable line
  degrades to global numbering.
- Detection has known false negatives, all answered "global": a guest Omarchy left behind
  because the destination block was full, and the moment between a hotplug and Omarchy's
  reconcile. A global desktop using ids above 10 can read as per-monitor. The explicit settings
  are the escape hatch.
- Workspace locks are keyed by id and do not follow Omarchy's renumbering. Not solved here.

## Assumptions and invalidation triggers

- *Assumes Omarchy ships no authoritative mode signal.* Trigger: a release merges a toggle ⇒
  amend; `"auto"` should read that signal first, and the layout check becomes a fallback.
- *Assumes the registry keeps the `block<TAB>connector<TAB>identity` line format.* Trigger: the
  format changes ⇒ amend `Logic.parseBlocks`.
- *Assumes blocks stay ten ids wide.* Trigger: Omarchy makes the block size configurable ⇒ amend;
  `Logic.SLOTS` must be read, not assumed.
- *Assumes Omarchy's adoption rule stays "same slot when free, else the first free one", and
  that it parks every monitor on a workspace of its own block.* Trigger: either changes ⇒ amend
  `Logic.adoptLua`, and the confirmation check in `Logic.effectiveBlocks`.
- *Assumes per-monitor behaviour on real hardware matches the mock.* Trigger: the hardware checks
  listed in the spec fail ⇒ amend the affected chunk.

## See also

- [[adrs/0002-compositor-dispatch-errors]] — the chunk rules `jumpLua` and `homedLua` follow.
- [[adrs/0007-scratchpad-first-class-box]] — specials are never numbered, owned or homed.
- [[frameworks/hyprland/compositor-state]] — why the decision is made against a snapshot.
- `docs/specs/2026-11-24-workspace-mode-design.md` — the measurements and the upstream survey.
