# Failure types

Choose the narrowest explanation supported by the state change and the
verifier. Where two causes still fit, name the observation that would separate
them. Multiple symptoms can share a cause.

- `tool-evidence-gap`: tool cannot report the state needed to verify itself.
- `verification-gap`: evidence exists but verifier ignores it or accepts a weak
  proxy.
- `provider-repeat`: provider keeps proposing an action after failed evidence.
- `runtime-label-bug`: final status misrepresents a stall or failed task.
- `setup-path-bug`: server, RCON, auth, spawn, or port setup blocked the run.
- `artifact-gap`: transcript cannot explain what changed or why.
- `visual-evidence-gap`: screenshots exist but are obstructed, renderer-skewed,
  or not cross-checked against world-state artifacts.
- `product-objective-gap`: runtime status passed and some mutations happened,
  but the human-facing objective was not achieved in a plausible form.
- `tool-contract-conversion-gap`: Actor Turn selected a useful logical path, but
  tool-call parsing, candidate schema, repair, verifier, or runtime contract
  prevented it from becoming executable behavior.
- `camera-obstruction-gap`: the bot-view screenshot is dominated by leaves,
  blocks, water, UI artifacts, or self-occlusion, so it cannot answer the user's
  visual question without a second camera or block evidence.
- `skill-ownership-gap`: per-agent action skill metadata exists but is not used
  to shape proposals or responsibilities.
- `skill-creation-gap`: a proposed learned/derived action skill lacks evidence,
  primitive contracts, verifier, lifecycle state, or safe promotion boundaries.
- `primitive-control-gap`: the tool combines targeting, movement, action, and
  pickup without enough local guards, cancellation, or drift checks.
- `target-selection-gap`: the tool chose a target that was too high, too far,
  stale, unreachable, or unrelated to the current task.
- `fixture-gap`: live fixture setup creates stale, high, unloaded, or
  cross-run-contaminated world state.
- `pickup-race`: the block was removed but the dropped item entered inventory
  later than the primitive or verifier expected.
- `current-run-proof-gap`: a historical transcript or single-skill pass exists,
  but the full implemented action-skill matrix does not pass in the current run.
- `loop-constriction`: observations produce actions, but choices collapse into a
  narrow subset such as observe/collect/craft/place despite a broader action
  surface.
- `state-consolidation-gap`: runtime evidence proves a world/inventory/container
  change, but settlement state, checklist, memory, or relationship state does
  not absorb it.
- `harness-narrowing`: prompts, fixtures, allowed actions, success criteria, or
  deterministic tests over-shape behavior so the NPC optimizes the harness
  instead of using the Mineflayer body broadly.
- `social-surface-gap`: a social-cycle run has little or no visible actor,
  `say`, shared-storage, relationship, obligation, or conversation evidence.
