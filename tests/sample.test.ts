import { describe, expect, it } from "vitest";
import {
  compareContracts,
  DEFAULT_CONTRACT_DICTIONARY,
  parseDocx,
  reviewContract,
  sampleContractFiles,
} from "../src/documents.js";

describe("sample contract", () => {
  it("is the same bytes on every load, so a saved project reattaches to it", async () => {
    const [first, second] = [sampleContractFiles(), sampleContractFiles()];
    expect((await parseDocx(first.original)).id).toBe((await parseDocx(second.original)).id);
    expect((await parseDocx(first.amendment)).id).toBe((await parseDocx(second.amendment)).id);
  });

  it("finds every dictionary category and resolves its British Columbia citations", async () => {
    const original = await parseDocx(sampleContractFiles().original);
    const review = reviewContract(original, { jurisdiction: "CA-BC" });
    const annotations = review.paragraphs.flatMap((paragraph) => paragraph.annotations);
    const categories = new Set(annotations.map((annotation) => annotation.categoryId).filter(Boolean));
    expect([...categories].sort()).toEqual(
      DEFAULT_CONTRACT_DICTIONARY.categories.map(({ id }) => id).sort(),
    );
    const citations = annotations.filter((annotation) => annotation.kind === "citation");
    expect(citations.length).toBeGreaterThanOrEqual(2);
    expect(citations.every((citation) => citation.url?.startsWith("https://www.bclaws.gov.bc.ca/"))).toBe(true);
  });

  it("gives the comparison a changed, an added and a removed clause", async () => {
    const files = sampleContractFiles();
    const comparison = compareContracts(await parseDocx(files.original), await parseDocx(files.amendment));
    expect(comparison.complete).toBe(true);
    expect(new Set(comparison.changes.map((change) => change.kind))).toEqual(
      new Set(["modified", "added", "removed"]),
    );
  });
});
