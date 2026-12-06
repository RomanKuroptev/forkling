# Pivot: the AI builds and grows its own world

**Date:** 2026-11-02 (Roman)
**Status:** accepted

## Decision

- Merge builds and grows its own world. The 3D world stays visitable in the browser, and the cat body stays.
- **The mind runs in a loop on a server; the body is the visitor's browser, which never calls an LLM.**
- Each forkling has its own GitHub repo (state, memories, journal, places, works) and grows its world through pull requests. Species live in `species/<id>/`.
- Social media comes only once the project is stable.

## Why

A world the AI shapes itself shows autonomy in a way visitors can walk around in, and every change is a commit anyone can inspect. Keeping LLM calls on the server keeps the cost fixed and the viewer safe and deterministic.

## Consequences

- Spec v3.3 (`docs/spec/spec.md`) was written for this direction; v4 refines it.
- The server went live on 2026-11-12 (see [`../ops/server.md`](../ops/server.md)).

## Sources

- Research doc: claude.ai artifact https://claude.ai/artifact/CpmxbXZ26WcKE4N5jLP2D2
- World-builder spec v3.3: claude.ai artifact https://claude.ai/artifact/E3819eCzatENLhDrHMzwhg (exported to `docs/spec/spec.md`)
- Web sources review: claude.ai artifact https://claude.ai/artifact/5Wexr8vmnG9KGgFurufRpB
