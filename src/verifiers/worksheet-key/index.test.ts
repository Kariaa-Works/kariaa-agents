import { expect, it } from "vitest";
import { TEXT_TASK, AUDIO_TASK } from "../../../tests/helpers/media.js";
import { describeVerifierConformance, verifierContext } from "../../core/conformance.js";
import type { NativeJob } from "../../core/types.js";
import { verifierApplies, verifyWork, type VerifyInput } from "../../core/verifier.js";
import { builtInVerifiers } from "../index.js";
import { worksheetKey } from "./index.js";

const job: NativeJob = { ...TEXT_TASK, title: "Which class reached 80 first?", tags: ["worksheet-key"] };
const good = `x Cedar Maple Pine
1 64 65 62
2 69 68 65
3 75 78 70
4 80 79 73
5 84 83 76
6 88 85 81
first >= 80
key 4 Cedar`;
const wrong = good.replace("key 4 Cedar", "key 4 Maple");
const unreadable = good.replace("6 88", "6 NaN");

function input(...pieces: string[]): VerifyInput {
  return { job, work: pieces.map((text) => ({ kind: "text", text })) };
}

describeVerifierConformance(worksheetKey, { pass: input(good), fail: input(wrong), uncertain: input(unreadable) });

it("runs in the built-in pipeline and gives the corrected key", async () => {
  const options = { verifiers: builtInVerifiers };
  expect(await verifyWork(input(good), options)).toMatchObject({ outcome: "pass", accepted_units: 1 });
  const result = await verifyWork(input(wrong), options);
  expect(result.outcome).toBe("fail");
  expect(result.verdicts.find((v) => v.verifier === "worksheet-key")?.checks[0]?.message).toContain("expected key 4 Cedar");
});

it("requires both the exact job tag and text media", async () => {
  for (const other of [TEXT_TASK, { ...job, tags: ["worksheet-key-extra"] }, { ...AUDIO_TASK, tags: job.tags }]) {
    expect(verifierApplies(worksheetKey, other)).toBe(false);
    const unrelated = { ...input(wrong), job: other };
    expect((await verifyWork(unrelated, { verifiers: builtInVerifiers })).verdicts.some((v) => v.verifier === worksheetKey.id)).toBe(false);
    expect(await worksheetKey.verify(unrelated, verifierContext())).toEqual({ verifier: worksheetKey.id, outcome: "pass", checks: [] });
  }
});

it.each([
  [">= 80", "4 Cedar", "pass"],
  [">= 80", "5 Cedar Maple", "fail"],
  ["> 80", "5 Maple Cedar", "pass"],
  ["> 80", "5 Cedar", "fail"],
  ["> 80", "never", "fail"],
  ["> 90", "never", "pass"],
  ["> 90", "4 Cedar", "fail"],
  ["<= 62", "1 Pine", "pass"],
  ["< 62", "never", "pass"],
  ["< 65", "1 Pine Cedar", "pass"],
] as const)("checks first %s with key %s", async (question, key, outcome) => {
  const piece = good.replace(">= 80", question).replace("4 Cedar", key);
  const result = await worksheetKey.verify(input(piece), verifierContext());
  expect(result).toMatchObject({ outcome, accepted_units: outcome === "pass" ? 1 : 0 });
});

it("uses the recorded x, including zero, and supports tabs and CRLF", async () => {
  const piece = "x\tA B\r\n-3 -4 -2\r\n0 0 -1\r\nfirst >= 0\r\nkey 0 A";
  expect((await worksheetKey.verify(input(piece), verifierContext())).outcome).toBe("pass");
});

it.each([
  unreadable,
  "",
  "A chart in a PDF",
  good.replace("Pine", "Cedar"),
  good.replace("6 88", "5 88"),
  good.replace("6 88", "2 88"),
  good.replace("6 88", "6"),
  good.replace(">= 80", "= 80"),
  good.replace(">= 80", ">= Infinity"),
  good.replace("80 79", "9007199254740993 79"),
  good.replace("80 79", "80.1 79"),
  good.replace("key 4 Cedar", "key never Cedar"),
  good.replace("key 4 Cedar", "key 4 Cedar Cedar"),
  good + " ".repeat(20_001),
])("refers unreadable worksheet %# to review", async (text: string) => {
  const result = await worksheetKey.verify(input(text), verifierContext());
  expect(result).toMatchObject({ outcome: "uncertain", accepted_units: 0, checks: [{ file: "text 1", details: { readable: false } }] });
});

it("counts only correct pieces and gives a contradiction priority over uncertainty", async () => {
  const batch = input(good, unreadable, wrong, good.replace(">= 80", "> 90").replace("4 Cedar", "never"));
  const result = await worksheetKey.verify(batch, verifierContext());
  expect(result).toMatchObject({ outcome: "fail", accepted_units: 2 });
  expect(result.checks.map((c) => c.file)).toEqual(["text 1", "text 2", "text 3", "text 4"]);
  expect(result.checks[1]?.message).toContain("Line 7");
});

it("cannot infer a key from an attachment", async () => {
  const batch = input(good);
  batch.work.push({ kind: "file", name: "chart.pdf", mime_type: "application/pdf", bytes: new Uint8Array() });
  expect(await worksheetKey.verify(batch, verifierContext())).toMatchObject({ outcome: "uncertain", accepted_units: 1 });
});

it("requests a worksheet when no evidence arrived", async () => {
  expect(await worksheetKey.verify(input(), verifierContext())).toMatchObject({
    outcome: "uncertain",
    accepted_units: 0,
    checks: [{ details: { readable: false } }],
  });
});

it("counts two distinct correct keys through all applicable verifiers", async () => {
  const other = good.replace(">= 80", "> 80").replace("4 Cedar", "5 Cedar Maple");
  expect(await verifyWork(input(good, other), { verifiers: builtInVerifiers })).toMatchObject({ outcome: "pass", accepted_units: 2 });
});
