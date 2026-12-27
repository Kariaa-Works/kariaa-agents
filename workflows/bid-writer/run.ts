/**
 * Bid writer: drafts the proposal that answers what the poster asked.
 *
 *   work trace --out workflows/bid-writer/trace.jsonl -- npx tsx workflows/bid-writer/run.ts
 *   work trace --out workflows/bid-writer/trace.jsonl -- npx tsx workflows/bid-writer/run.ts --act   (needs KARIAA_API_KEY)
 *
 * Finds tasks that fit a person, reads the best matches in full, drafts a
 * tailored proposal from their profile, verifies it against the job's own
 * requirements, and reports exactly what to send next.
 *
 * Finding, reading and verifying need no key. `--act` applies to the single
 * best Kariaa task marked `agent-allowed`, once, only when KARIAA_API_KEY is
 * set, the answers are complete and the exact note passes verification.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProtocol, ProtocolError, type Job, type Application, type Verification } from "../../src/index.js";

type Profile = {
  name: string;
  title: string;
  skills: string[];
  searches: string[];
  kind?: "task" | "listing";
  remote?: boolean;
  intro: string;
  /** Answers by question id, only what the person gave. Never invented. */
  answers?: Record<string, string | string[]>;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const profile = JSON.parse(fs.readFileSync(path.join(here, "profile.json"), "utf8")) as Profile;
const wantsAct = process.argv.includes("--act");
/** Writes made per run. One is enough to prove the loop; more is noise for real reviewers. */
const MAX_APPLIES = 1;
const ACTIONABLE = ["apply", "upload", "submit"] as const;

function score(job: Job): { points: number; why: string[] } {
  const text = `${job.title} ${job.summary ?? ""} ${(job.tags ?? []).join(" ")}`.toLowerCase();
  const why: string[] = [];
  let points = 0;
  const matched = profile.skills.filter((skill) => text.includes(skill.toLowerCase()));
  if (matched.length) {
    points += matched.length * 3;
    why.push(`matches ${matched.join(", ")}`);
  }
  const actionable = ACTIONABLE.filter((stage) => job.stages.includes(stage));
  if (actionable.length) {
    points += 2 + actionable.length;
    why.push(`can ${actionable.join(" + ")} through the API`);
  }
  if (job.pay?.text || job.pay?.min !== undefined) {
    points += 1;
    why.push(`pay stated: ${job.pay.text ?? `${job.pay.min} ${job.pay.currency ?? ""}`.trim()}`);
  }
  if (profile.remote && job.location?.remote) points += 1;
  return { points, why };
}

/** The job's questions the profile answers. A question the person has not answered is left out. */
function answersFor(job: Job): Record<string, string | string[]> {
  const answers: Record<string, string | string[]> = {};
  for (const question of job.requirements?.questions ?? []) {
    const known = profile.answers?.[question.id];
    if (known !== undefined) answers[question.id] = known;
  }
  return answers;
}

function draftProposal(job: Job, answers: Record<string, string | string[]>, message: string): string {
  const required = (job.requirements?.questions ?? []).filter((q) => q.required);
  const missing = required.filter((q) => answers[q.id] === undefined).map((q) => q.question);
  const lines: string[] = [];
  lines.push(`Proposal for: ${job.title}`);
  if (job.org) lines.push(`Posted by: ${job.org}`);
  lines.push(`Prepared for: ${profile.name} — ${profile.title}`);
  lines.push("");
  lines.push("Why I fit:");
  lines.push(`- ${profile.intro}`);
  if (profile.skills.length) lines.push(`- Relevant skills: ${profile.skills.join(", ")}`);
  lines.push("");
  lines.push("Your questions, answered:");
  const questions = job.requirements?.questions ?? [];
  const answered = questions.filter((q) => answers[q.id] !== undefined);
  if (answered.length === 0) {
    lines.push(
      questions.length
        ? "- No screening answers provided yet; see what is still needed below."
        : "- (no screening questions for this task)",
    );
  }
  for (const q of answered) {
    const a = answers[q.id];
    lines.push(`- ${q.question}: ${Array.isArray(a) ? a.join(", ") : a}`);
  }
  if (missing.length) {
    lines.push("");
    lines.push("Still needed from you before sending:");
    for (const m of missing) lines.push(`- ${m}`);
  }
  lines.push("");
  lines.push("Message to the poster:");
  lines.push(message);
  const files = job.requirements?.files;
  if (files) {
    lines.push("");
    lines.push(`What to attach before submitting: ${files.count ?? ""} file(s) of kind ${files.kinds.join("/")}.`);
  }
  return lines.join("\n");
}

async function main(): Promise<void> {
  const protocol = await createProtocol(); // reads keys from .env, runs fine with none
  const lines: string[] = [`# Drafted proposals for ${profile.name}`, ""];
  try {
    // 1. Find: one search per phrase, merged by id across every platform.
    const found = new Map<string, Job>();
    for (const query of profile.searches) {
      const result = await protocol.search({
        query,
        limit: 10,
        ...(profile.kind ? { kind: profile.kind } : {}),
        ...(profile.remote ? { remote: true } : {}),
      });
      for (const job of result.jobs) found.set(job.id, job);
      for (const miss of result.partial) console.error(`  ${miss.connector} did not answer: ${miss.error.code}`);
      console.log(`search "${query}": ${result.jobs.length} results`);
    }

    // 2. Rank, then read the best five in full.
    const ranked = [...found.values()]
      .map((job) => ({ job, ...score(job) }))
      .sort((a, b) => b.points - a.points)
      .slice(0, 5);

    let writeAttempts = 0;
    for (const pick of ranked) {
      let job = pick.job;
      try {
        job = await protocol.get(pick.job.id);
      } catch (error) {
        console.error(`  could not read ${pick.job.id}: ${error instanceof ProtocolError ? error.code : String(error)}`);
        continue;
      }

      const answers = answersFor(job);
      const required = (job.requirements?.questions ?? []).filter((q) => q.required);
      const missing = required.filter((q) => answers[q.id] === undefined).map((q) => q.question);
      const answersComplete = missing.length === 0;

      // 3. Draft deterministically from the profile only; never invent a person's history.
      const message = profile.intro;
      const proposal = draftProposal(job, answers, message);

      // 4. Verify the exact note and answers that --act would send before anything is sent.
      let verification: (Verification & { job_id: string }) | undefined;
      try {
        verification = await protocol.verify(job.id, [{ text: message }], answers);
      } catch (error) {
        console.error(`  verify failed for ${job.id}: ${error instanceof ProtocolError ? error.code : String(error)}`);
      }
      const problems = verification
        ? verification.verdicts
            .flatMap((v) => v.checks)
            .filter((c) => !c.ok)
            .map((c) => c.message)
        : [];
      const verificationPass = verification?.outcome === "pass";
      const agentAllowed = (job.tags ?? []).includes("agent-allowed");

      // 5. Act only when asked, only once, only for an agent-allowed Kariaa task,
      // and only after the exact note and answers have passed verification.
      const canApply =
        wantsAct &&
        writeAttempts < MAX_APPLIES &&
        job.connector === "kariaa" &&
        job.stages.includes("apply") &&
        agentAllowed &&
        answersComplete &&
        verificationPass &&
        Boolean(process.env.KARIAA_API_KEY);

      let next: string;
      if (!job.stages.includes("apply")) {
        next = job.url ? `Read-only here; finish on the platform: ${job.url}` : "Read-only here; finish on the platform's site.";
      } else if (!answersComplete) {
        next = `Before applying, answer: ${missing.join("; ")}`;
      } else if (!verification) {
        next = "Verification did not run; review the draft before applying.";
      } else if (!verificationPass) {
        next = "Not ready to send: fix the verification problems above.";
      } else if (!agentAllowed) {
        next = "Draft ready for a person; automated apply is limited to agent-allowed tasks.";
      } else if (canApply) {
        next = "Applying now (--act)…";
      } else if (wantsAct && !process.env.KARIAA_API_KEY) {
        next = job.url
          ? `Set KARIAA_API_KEY to apply automatically, or apply manually: ${job.url}`
          : "Set KARIAA_API_KEY to apply automatically, or apply manually through the platform.";
      } else {
        next = job.url ? `Ready to apply: ${job.url}` : "Ready to apply through the API.";
      }

      lines.push(
        `## ${job.title}${job.org ? ` · ${job.org}` : ""}`,
        "",
        `- id: \`${job.id}\``,
        `- fit: ${pick.why.join("; ") || "closest match"}`,
      );
      if (job.pay?.text) lines.push(`- pay: ${job.pay.text}`);
      lines.push(`- answers: ${answersComplete ? "complete" : `missing ${missing.length}`}`);
      if (verification)
        lines.push(`- verify (note + answers): **${verification.outcome}**${problems.length ? ` · ${problems.join("; ")}` : ""}`);
      lines.push(`- next: ${next}`);
      lines.push("", "```", proposal, "```", "");

      if (canApply) {
        writeAttempts += 1;
        try {
          const application: Application = await protocol.apply(job.id, { answers, note: message });
          lines.push(
            `- applied: \`${application.id}\` is **${application.stage}**${application.next ? ` · next: ${application.next}` : ""}`,
          );
        } catch (error) {
          const err = error instanceof ProtocolError ? error : undefined;
          lines.push(`- apply failed: ${err ? `${err.code}: ${err.message}` : String(error)}`);
        }
      }
    }

    const out = path.resolve(".work", "proposals.md");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, lines.join("\n"), "utf8");
    console.log(`\n${ranked.length} drafts from ${found.size} results. Report: ${path.relative(process.cwd(), out)}`);
  } finally {
    await protocol.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
