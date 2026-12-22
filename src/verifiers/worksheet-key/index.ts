import {
  combineOutcomes,
  defineVerifier,
  verifierApplies,
  type Check,
  type Verdict,
  type Verifier,
  type VerifyInput,
} from "../../core/verifier.js";

const id = "worksheet-key";

function validNames(names: string[]): boolean {
  return names.length > 0 && names.every((name) => /^[A-Za-z][A-Za-z0-9_-]*$/u.test(name)) && new Set(names).size === names.length;
}

function integer(token: string | undefined): token is string {
  return token !== undefined && /^-?\d+$/u.test(token) && Number.isSafeInteger(Number(token));
}

function inspect(text: string, file: string): Check {
  const unreadable = (reason: string): Check => ({
    id: "worksheet_format",
    ok: false,
    file,
    message: `${file}: ${reason}`,
    details: { readable: false },
  });
  if (text.length > 20_000) return unreadable("Split the worksheet into pieces of at most 20,000 characters.");
  const lines = text
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.trim().split(/[ \t]+/u));
  if (lines.length < 4) return unreadable("Include the header, data rows, first question and key.");
  const [axis, ...names] = lines.shift()!;
  if (axis !== "x" || !validNames(names)) return unreadable("Start with x and a unique identifier for each series.");

  const [key, at, ...claimed] = lines.pop()!;
  const [question, op, limit, extra] = lines.pop()!;
  if (question !== "first" || !op || ![">=", ">", "<=", "<"].includes(op) || !integer(limit) || extra !== undefined)
    return unreadable("Use first followed by >=, >, <= or < and a safe integer threshold.");
  const never = at === "never" && claimed.length === 0;
  if (key !== "key" || (!never && (!integer(at) || !validNames(claimed))))
    return unreadable("Use key never or key followed by x and each winning series once.");

  const threshold = Number(limit);
  const meets = (value: number): boolean => {
    switch (op) {
      case ">=":
        return value >= threshold;
      case ">":
        return value > threshold;
      case "<=":
        return value <= threshold;
      default:
        return value < threshold;
    }
  };

  let previous = -Infinity;
  let first: number | undefined;
  let winners: string[] = [];
  // Keep validating the rest of the grid even after a match.
  for (const [index, row] of lines.entries()) {
    if (row.length !== names.length + 1 || !row.every(integer))
      return unreadable(`Line ${index + 2} needs x and ${names.length} scores, all safe integers.`);
    const x = Number(row[0]);
    if (x <= previous) return unreadable(`Line ${index + 2} needs an x greater than ${previous}.`);
    previous = x;
    if (first === undefined) {
      winners = names.filter((_, column) => meets(Number(row[column + 1])));
      if (winners.length) first = x;
    }
  }

  const expected = first === undefined ? "key never" : `key ${first} ${winners.join(" ")}`;
  const proposed = new Set(claimed);
  const correct =
    first === undefined ? never : Number(at) === first && proposed.size === winners.length && winners.every((name) => proposed.has(name));
  return {
    id: "first_threshold",
    ok: correct,
    file,
    message: `${file}: first ${op} ${limit} — ${correct ? "confirmed" : "expected"} ${expected}`,
  };
}

export const worksheetKey: Verifier = defineVerifier({
  id,
  name: "Worksheet answer key",
  description: "Checks the first recorded threshold and all tied series in a text grid. Unreadable worksheets need review.",
  applies: { media: ["text"], tags: [id] },
  deterministic: true,
  verify({ job, work }: VerifyInput): Verdict {
    if (!verifierApplies(worksheetKey, job)) return { verifier: id, outcome: "pass", checks: [] };
    const checks: Check[] = work.map((piece, index) =>
      piece.kind === "text"
        ? inspect(piece.text, `text ${index + 1}`)
        : {
            id: "worksheet_format",
            ok: false,
            file: piece.name,
            message: `${piece.name}: provide the grid and key as text.`,
            details: { readable: false },
          },
    );
    if (!checks.length)
      checks.push({ id: "worksheet_format", ok: false, message: "Provide a worksheet as text.", details: { readable: false } });
    return {
      verifier: id,
      outcome: combineOutcomes(checks.map((check) => (check.ok ? "pass" : check.details?.readable === false ? "uncertain" : "fail"))),
      checks,
      accepted_units: checks.filter((check) => check.ok).length,
    };
  },
});
