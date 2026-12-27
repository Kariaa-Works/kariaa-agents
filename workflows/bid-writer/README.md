# Bid writer

Finds tasks that fit a person and drafts the proposal that answers what the poster asked. It then checks the exact note and screening answers against the job's own requirements before anything is sent, so a person starts from ready-to-review text instead of a blank form.

## Run it

```bash
work trace --out workflows/bid-writer/trace.jsonl -- npx tsx workflows/bid-writer/run.ts
work watch
```

The full report is written to `.work/proposals.md`. Change who it writes for in [profile.json](profile.json): name, skills, searches, and a short introduction. The included profile is a synthetic example; use a local copy with the person's own words for a real application. Keep real personal details out of the committed profile and trace.

## Optional apply

With `KARIAA_API_KEY` set, `--act` can apply to one Kariaa task:

```bash
work trace --out workflows/bid-writer/trace.jsonl -- npx tsx workflows/bid-writer/run.ts --act
```

Automated apply is limited to a task tagged `agent-allowed`. It also requires complete answers and a **passing** verification of the exact note and answers. A run makes at most one apply attempt, with one note and its screening answers; it never uploads or submits work. Without `--act`, or without the key, it sends nothing.

## What it does

1. **Find.** One search per phrase in the profile, merged across every platform in the catalog.
2. **Rank.** Skills that match, whether the job can be acted on through the API, and pay that is stated.
3. **Read.** The top five in full, for their questions, rules and how to apply.
4. **Draft.** A deterministic proposal built only from the profile: a fit note, the screening questions the person answered, a cover note, and what still needs attaching. No model or outside biographical claims are used.
5. **Verify.** Runs `verify` on the exact note and answers before anything is sent, and reports the outcome and each problem it caught.
6. **Next step.** One line per task: ready to apply, what to answer or fix first, where to finish on the platform's site, or why automated apply is not allowed.

## What it needs

- No key to find, read, draft and verify.
- `KARIAA_API_KEY` only for the optional `--act` apply step, which sends at most one application as the key's owner.

A run never invents anything about the person: it uses only what `profile.json` provides, and a question the profile does not answer is listed as "still needed" rather than guessed.

## What we learned

- The same `verify` an agent runs before sending is the most useful thing to show a person: it turns "apply" into "here is what is missing before you apply."
- Most tasks still need the person for something — a file to attach, a question only they can answer, or a finish on the platform's site. A good workflow reports that honestly instead of pretending the loop is closed.
- Ranking jobs an agent can act on first changes the shortlist more than any keyword tuning; an `agent-allowed` tag and a passing check are safer gates than a key alone.
