# Decisions

This is the append-only decision log for this project.

Do not rewrite historical decisions. If a decision changes, append a new entry that supersedes the earlier one.

## Entry Format

Copy this block for each approved decision:

Use a short, stable project prefix approved by David, such as `SLQ` or `WIL`, followed by a four-digit sequence. Reserve `P000` for Project 000.

```markdown
## YYYY-MM-DD - [PREFIX]-0001

- Date: `[YYYY-MM-DD]`.
- Decision: `[WHAT WAS APPROVED]`.
- Reason: `[WHY THIS DECISION WAS MADE]`.
- Impact: `[WHAT CHANGES BECAUSE OF IT]`.
- Owner: David.
- Status: Active.
- Review trigger: `[WHEN TO REVISIT]`.
- Supersedes: None.
```
