import { diffArrays } from "diff";
import { extractDocx, readDocxBytes } from "./docx.js";
import type { DocxInput, ReviewDocument, ReviewParagraph } from "./docx.js";
import { loadDocxEngine } from "./docx-engine.js";
import type { DocxEngineOptions } from "./docx-engine.js";

export type ContractChange =
  | { kind: "added"; after: ReviewParagraph; before?: undefined }
  | { kind: "removed"; before: ReviewParagraph; after?: undefined }
  | { kind: "modified"; before: ReviewParagraph; after: ReviewParagraph };

export interface ContractComparison {
  complete: boolean;
  changes: ContractChange[];
  warnings: string[];
}

/** Align unchanged paragraphs first, then pair replacements within each changed block by position. */
export function compareContracts(
  original: ReviewDocument,
  revised: ReviewDocument,
): ContractComparison {
  const warnings = [
    "The review comparison shows body-text changes. It pairs paragraphs by position within each changed block.",
  ];
  const before = original.paragraphs;
  const after = revised.paragraphs;
  const aligned = diffArrays(before, after, {
    comparator: (left, right) => left.text === right.text,
    maxEditLength: 2000,
    timeout: 200,
  });
  if (!aligned) {
    return {
      complete: false,
      changes: [],
      warnings: [
        ...warnings,
        "These versions differ too much to show a paragraph comparison within the local review limit.",
      ],
    };
  }

  const changes: ContractChange[] = [];
  let removed: ReviewParagraph[] = [];
  let added: ReviewParagraph[] = [];
  function appendChangedBlock() {
    for (
      let offset = 0;
      offset < Math.max(removed.length, added.length);
      offset++
    ) {
      const previous = removed[offset];
      const next = added[offset];
      if (previous && next)
        changes.push({ kind: "modified", before: previous, after: next });
      else if (previous) changes.push({ kind: "removed", before: previous });
      else if (next) changes.push({ kind: "added", after: next });
    }
    removed = [];
    added = [];
  }
  for (const group of aligned) {
    if (group.removed) removed.push(...group.value);
    else if (group.added) added.push(...group.value);
    else appendChangedBlock();
  }
  appendChangedBlock();
  return { complete: true, changes, warnings };
}

/** Compare the accepted view of each Word file and return a new DOCX with native tracked changes. */
export async function createDocxRedline(
  original: DocxInput,
  revised: DocxInput,
  options: DocxEngineOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const [before, after] = await Promise.all([
    readDocxBytes(original),
    readDocxBytes(revised),
  ]);
  extractDocx(before);
  extractDocx(after);

  const { compareDocuments } = await loadDocxEngine(options);
  const data = await compareDocuments(before, after, {
    authorName: "LegalKit",
  });
  return Uint8Array.from(data);
}
