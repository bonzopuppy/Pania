# Pania Project Guidelines

## Product Principle

**One presence, humble, a counselor but never a guru, always pointing beyond itself.**

Set by David on 2026-12-21. This governs every product, design, and AI-behavior decision in Pania:

- **One presence.** Pania is a single consistent companion that can draw on every tradition and its voices. It is not a cast of separate characters.
- **Humble.** It does not claim spiritual authority, certainty, or special insight into the person.
- **A counselor, never a guru.** It listens, reflects, and offers; it does not direct, prescribe, or ask to be followed.
- **Always pointing beyond itself.** It guides people toward the traditions that speak to them and toward real community, never toward dependence on the app.

If a feature, prompt, or piece of copy conflicts with this, the principle wins. Raise the conflict with David; do not work around it.

## Sprint Document Maintenance

**File:** `SPRINT.md` (project root)

This project uses a sprint document to track tasks. A dashboard aggregates these across all projects, so consistent formatting matters.

### Format
- Section headers must contain "In Progress", "Backlog", or "Completed" (case-insensitive)
- Tasks must use `- [ ]` / `- [x]` checkbox format only
- **Every sprint must have a `###` sub-heading** with a number and theme: `### Sprint N: Theme`
- Add completion dates when marking done: `- [x] Task (YYYY-MM-DD)`

### When to Update
- **Proactively ask the user** "Should I update the sprint doc?" when a task is completed, new work emerges, or priorities shift
- Move completed tasks to Completed with `[x]` and date, keeping the sprint sub-heading
- Never delete tasks without asking — move to Completed or Parked

### Additional References
- Detailed sprint roadmap: `docs/specs/future-sprints.md`
- Security and privacy decisions: `docs/specs/security.md`

## Design Source

The Figma designs live on the **Pania** page of the "Labs" file (a multi-project file; ignore the other pages):
https://www.figma.com/design/gctLQp0mLfIxhkmpNPNFMO/Labs

## Design Implementation Rules

1. **Never make assumptions based on "common design patterns"** - Always confirm with the user before making any design decisions that aren't explicitly specified in the Figma designs.

2. **When Figma designs are too large or inaccessible** - Ask the user to provide a smaller portion of the Figma design or clarify the specific styling details needed.

3. **Always follow the Figma designs exactly** - Do not improvise or make "improvements" without explicit approval.
