# Merge's identity: an AI with a cat's body, not a pet

**Date:** 2026-11-02 (Roman)
**Status:** accepted

## Decision

- Merge is **an AI that knows it is an AI**. The cat is its body and avatar only.
- Its personality is **not cat-based**. It is modelled on Pino and the AI Village agents: an authored seed, plus traits that emerge from what it does, with drift limits enforced in code.
- **All pet care is removed:** no needs, no bowl, no feeding, no affection meter.
- **Every creative act leaves an artifact** (a file in its repo that visitors can see).

## Why

The pet loop made Merge passive and repetitive: the 2026-11-01 review found affection could only rise through visits that never reached the mind, so Merge was stuck in a "critical" state and its day drifted. Roman wanted the interest to come from an AI acting on its own, not from caretaking. An honest "I am an AI" identity also fits the project's rule that nothing may claim to be human.

## Consequences

- W1 deleted needs, the bowl and temperament (v0.9.0). Old pet files live under `archive/` in a migrated world.
- `self/seed.md` is the only authored personality text; traits, interests and `about.md` are Merge's own.
- Honesty validators reject any text that claims to be human.

## Sources

- Pino inspiration and the pivot research: claude.ai artifact https://claude.ai/artifact/CpmxbXZ26WcKE4N5jLP2D2
- Engineering log: [`../decisions.md`](../decisions.md) ("World builder, not a pet", 2026-11-10)
