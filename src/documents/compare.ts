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

function clauseNumber(text: string): string | undefined {
  const match = /^\s*(?:(?:clause|section|article)\s+(\d+(?:\.\d+)*[a-z]?)\b|(\d+(?:\.\d+)+[a-z]?)\.?\s|(\d+[a-z]?)[.)]\s)/i.exec(text);
  return (match?.[1] ?? match?.[2] ?? match?.[3])?.toLowerCase();
}

function numberedParagraphs(paragraphs: ReviewParagraph[]) {
  const numbers = new Map<ReviewParagraph, string>();
  const counts = new Map<string, number>();
  for (const paragraph of paragraphs) {
    const number = clauseNumber(paragraph.text);
    if (!number) continue;
    numbers.set(paragraph, number);
    counts.set(number, (counts.get(number) ?? 0) + 1);
  }
  return { numbers, counts };
}

function shareTextPrefix(left: string, right: string): boolean {
  const first = left.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const second = right.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return first.length >= 4 && first.slice(0, 3).every((word, index) => word === second[index]);
}

/** Align exact text and unique clause numbers in order. Leave ambiguous changes unpaired. */
export function compareContracts(
  original: ReviewDocument,
  revised: ReviewDocument,
): ContractComparison {
  const warnings = [
    "The comparison uses body text and visible clause numbers. Uncertain matches appear as separate additions and removals.",
  ];
  const before = original.paragraphs;
  const after = revised.paragraphs;
  const left = numberedParagraphs(before);
  const right = numberedParagraphs(after);
  const aligned = diffArrays(before, after, {
    comparator: (previous, next) => {
      if (previous.text === next.text) return true;
      const clause = left.numbers.get(previous);
      return clause !== undefined && clause === right.numbers.get(next) &&
        left.counts.get(clause) === 1 && right.counts.get(clause) === 1;
    },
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
    const previous = removed.length === 1 ? removed[0] : undefined;
    const next = added.length === 1 ? added[0] : undefined;
    if (previous && next && !left.numbers.has(previous) && !right.numbers.has(next) && shareTextPrefix(previous.text, next.text)) {
      changes.push({ kind: "modified", before: previous, after: next });
    } else {
      for (const paragraph of removed) changes.push({ kind: "removed", before: paragraph });
      for (const paragraph of added) changes.push({ kind: "added", after: paragraph });
    }
    removed = [];
    added = [];
  }
  let beforeIndex = 0;
  let afterIndex = 0;
  for (const group of aligned) {
    const count = group.count ?? group.value.length;
    if (group.removed) {
      removed.push(...before.slice(beforeIndex, beforeIndex + count));
      beforeIndex += count;
    } else if (group.added) {
      added.push(...after.slice(afterIndex, afterIndex + count));
      afterIndex += count;
    } else {
      appendChangedBlock();
      for (let index = 0; index < count; index++) {
        const previous = before[beforeIndex++];
        const next = after[afterIndex++];
        if (previous && next && previous.text !== next.text)
          changes.push({ kind: "modified", before: previous, after: next });
      }
    }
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
