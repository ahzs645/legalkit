import { detectCitations } from "../citations.js";
import type { ReviewDocument, ReviewParagraph } from "./docx.js";

export interface ContractDictionary {
  id: string;
  version: string;
  categories: readonly { id: string; label: string }[];
  entries: readonly {
    id: string;
    categoryId: string;
    terms: readonly string[];
    label?: string;
  }[];
}

export const DEFAULT_CONTRACT_DICTIONARY: ContractDictionary = {
  id: "general-contract-review",
  version: "1.0.0",
  categories: [
    { id: "liability", label: "Liability and damages" },
    { id: "warranties", label: "Warranties" },
    { id: "termination", label: "Termination" },
    { id: "intellectual-property", label: "Intellectual property" },
    { id: "law", label: "Governing law and disputes" },
  ],
  entries: [
    {
      id: "indemnity",
      categoryId: "liability",
      label: "Indemnity",
      terms: ["indemnify", "indemnity", "indemnification", "hold harmless"],
    },
    {
      id: "damages",
      categoryId: "liability",
      terms: [
        "limitation of liability",
        "consequential damages",
        "liquidated damages",
        "liability cap",
        "liability",
        "latent defects",
      ],
    },
    {
      id: "warranty",
      categoryId: "warranties",
      terms: [
        "warranty",
        "warranties",
        "warrants",
        "merchantability",
        "fitness for a particular purpose",
      ],
    },
    {
      id: "termination",
      categoryId: "termination",
      terms: [
        "terminate for convenience",
        "termination for convenience",
        "termination for cause",
        "termination",
        "terminate",
        "notice to cure",
      ],
    },
    {
      id: "ip",
      categoryId: "intellectual-property",
      terms: [
        "intellectual property",
        "work made for hire",
        "moral rights",
        "copyright",
        "patent",
      ],
    },
    {
      id: "disputes",
      categoryId: "law",
      terms: [
        "governing law",
        "choice of law",
        "dispute resolution",
        "jurisdiction",
        "arbitration",
      ],
    },
  ],
};

interface AnnotationSpan {
  id: string;
  start: number;
  end: number;
  text: string;
  prefix: string;
  suffix: string;
  label: string;
}

export type ReviewAnnotation = AnnotationSpan &
  (
    | { kind: "match"; categoryId: string; ruleId: string; url?: undefined }
    | {
        kind: "citation";
        categoryId?: undefined;
        ruleId?: undefined;
        url?: string;
      }
  );

export interface ContractReview {
  documentId: string;
  dictionaryId: string;
  dictionaryVersion: string;
  paragraphs: (ReviewParagraph & { annotations: ReviewAnnotation[] })[];
}

interface ReviewOptions {
  dictionary?: ContractDictionary;
  jurisdiction?: string;
}

const ANCHOR_CONTEXT_LENGTH = 32;
const MAX_ANNOTATIONS = 25000;
const escapePattern = (word: string) =>
  word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function compileDictionary(dictionary: ContractDictionary) {
  const categories = new Map(
    dictionary.categories.map((category) => [category.id, category.label]),
  );
  if (
    categories.size !== dictionary.categories.length ||
    !dictionary.id ||
    !dictionary.version
  ) {
    throw new Error(
      "A document dictionary must have an ID, a version, and unique categories.",
    );
  }
  const ruleIds = new Set<string>();
  let termCount = 0;
  return dictionary.entries.map((entry) => {
    const categoryLabel = categories.get(entry.categoryId);
    if (!categoryLabel || !entry.id || ruleIds.has(entry.id)) {
      throw new Error(
        "Dictionary entries need unique IDs and valid categories.",
      );
    }
    ruleIds.add(entry.id);
    termCount += entry.terms.length;
    if (
      termCount > 512 ||
      entry.terms.length === 0 ||
      entry.terms.some((term) => !term.trim() || term.length > 160)
    ) {
      throw new Error(
        "The review dictionary has too many terms or contains an unsupported term.",
      );
    }
    const alternatives = [...entry.terms]
      .sort((left, right) => right.length - left.length)
      .map((term) => term.trim().split(/\s+/u).map(escapePattern).join("\\s+"));
    return {
      categoryId: entry.categoryId,
      ruleId: entry.id,
      label: entry.label ?? categoryLabel,
      pattern: new RegExp(
        `(?<![\\p{L}\\p{N}\\p{M}_])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}\\p{M}_])`,
        "giu",
      ),
    };
  });
}

function anchorSpan(
  documentId: string,
  paragraph: ReviewParagraph,
  key: string,
  start: number,
  end: number,
) {
  return {
    id: `${documentId}/${paragraph.id}/${key}/${start}-${end}`,
    start,
    end,
    text: paragraph.text.slice(start, end),
    prefix: paragraph.text.slice(
      Math.max(0, start - ANCHOR_CONTEXT_LENGTH),
      start,
    ),
    suffix: paragraph.text.slice(end, end + ANCHOR_CONTEXT_LENGTH),
  };
}

/** Report literal matches and explicit citations with offsets in the unmodified paragraph text. */
export function reviewContract(
  document: ReviewDocument,
  options: ReviewOptions = {},
): ContractReview {
  const dictionary = options.dictionary ?? DEFAULT_CONTRACT_DICTIONARY;
  const rules = compileDictionary(dictionary);
  let annotationCount = 0;
  return {
    documentId: document.id,
    dictionaryId: dictionary.id,
    dictionaryVersion: dictionary.version,
    paragraphs: document.paragraphs.map((paragraph) => {
      const annotations: ReviewAnnotation[] = [];
      const candidates = rules.flatMap(
        ({ categoryId, ruleId, label, pattern }) =>
          Array.from(paragraph.text.matchAll(pattern), (match) => ({
            categoryId,
            ruleId,
            label,
            start: match.index,
            end: match.index + match[0].length,
          })),
      );
      // The longest term at a given offset takes precedence within its category.
      const categoryEnds = new Map<string, number>();
      candidates.sort(
        (left, right) => left.start - right.start || right.end - left.end,
      );
      for (const { categoryId, ruleId, label, start, end } of candidates) {
        if ((categoryEnds.get(categoryId) ?? 0) > start) continue;
        categoryEnds.set(categoryId, end);
        const key = `${dictionary.id}@${dictionary.version}/${ruleId}`;
        annotations.push({
          ...anchorSpan(document.id, paragraph, key, start, end),
          kind: "match",
          categoryId,
          ruleId,
          label,
        });
      }
      for (const { start, end, reference } of detectCitations(paragraph.text, {
        jurisdiction: options.jurisdiction,
      })) {
        annotations.push({
          ...anchorSpan(document.id, paragraph, reference.sourceId.replace(/^unresolved\./, ""), start, end),
          kind: "citation",
          label:
            reference.label ?? reference.fullCitation ?? reference.instrument,
          url: reference.publisherUrl,
        });
      }
      annotations.sort(
        (left, right) => left.start - right.start || right.end - left.end,
      );
      annotationCount += annotations.length;
      if (annotationCount > MAX_ANNOTATIONS)
        throw new Error("This selection produced too many review annotations.");
      return { ...paragraph, annotations };
    }),
  };
}
