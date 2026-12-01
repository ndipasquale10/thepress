# Agent log

The agent team's memory. The Lead appends one entry per cycle (newest at the
bottom) and reads the last few before starting the next. Format:

```
## YYYY-MM-DD · B-### title
- Outcome: shipped PR #… / blocked / waiting on review
- Reviewers caught: …
- Follow-ups added: B-…
- Lesson: one thing to do differently next time
```

---

## 2026-12-01 · Team set up
- Outcome: agents, `/improve` playbook, backlog and this log created.
- Lesson: grep `src/` before trusting a doc's "not shipped": several items
  in the design docs had already shipped.
