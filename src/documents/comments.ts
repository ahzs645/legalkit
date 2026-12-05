import {
  MAIN_DOCX_PART,
  docxDocumentId,
  extractDocx,
  readDocxBytes,
} from "./docx.js";
import type { DocxInput } from "./docx.js";
import { loadDocxEngine } from "./docx-engine.js";
import type { DocxEngineOptions } from "./docx-engine.js";

export const MAX_WORD_REVIEW_COMMENTS = 50;

export interface WordReviewComment {
  paragraphId: string;
  /** UTF-16 offsets from the review paragraph, with an exclusive end. */
  start: number;
  end: number;
  /** The exact selected text from the reviewed file. */
  text: string;
  /** A reviewer's note or review status, saved as plain text. */
  comment: string;
}

function escapeNote(note: string): string {
  return note
    .trim()
    .replace(/\r\n?/g, "\n")
    .replace(/[!-/:-@\[-`{-~]/g, "\\$&");
}

function splitsCodePoint(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return (
    before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
  );
}

/** Write native Word comments to a new copy. Any stale or unsupported range prevents the export. */
export async function createAnnotatedDocx(
  input: DocxInput,
  documentId: string,
  comments: readonly WordReviewComment[],
  options: DocxEngineOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  if (!comments.length || comments.length > MAX_WORD_REVIEW_COMMENTS) {
    throw new Error(
      `Choose between 1 and ${MAX_WORD_REVIEW_COMMENTS} reviewed hits for Word export.`,
    );
  }

  const requestedComments = comments.map((comment) => ({ ...comment }));
  const bytes = await readDocxBytes(input);
  if ((await docxDocumentId(bytes)) !== documentId)
    throw new Error(
      "The reviewed document has changed. Reopen it before exporting comments.",
    );

  const { paragraphs, paragraphPaths } = extractDocx(bytes);
  const paragraphText = new Map(
    paragraphs.map((paragraph) => [paragraph.id, paragraph.text]),
  );
  for (const comment of requestedComments) {
    const paragraph = paragraphText.get(comment.paragraphId);
    if (
      paragraph === undefined ||
      !Number.isSafeInteger(comment.start) ||
      !Number.isSafeInteger(comment.end) ||
      comment.start < 0 ||
      comment.end > paragraph.length ||
      comment.end <= comment.start ||
      splitsCodePoint(paragraph, comment.start) ||
      splitsCodePoint(paragraph, comment.end) ||
      paragraph.slice(comment.start, comment.end) !== comment.text
    ) {
      throw new Error(
        "A reviewed quote has changed. Reopen the document before exporting comments.",
      );
    }
    if (
      !comment.comment.trim() ||
      comment.comment.length > 2000 ||
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(
        comment.comment,
      )
    ) {
      throw new Error(
        "Each Word comment needs a note or review status of 2,000 characters or fewer.",
      );
    }
  }

  const { openDocxSession } = await loadDocxEngine(options);
  const session = openDocxSession(bytes);
  try {
    const { locations } = session.getAnchorLocations();
    const anchorsByPath = new Map<string, Set<string>>();
    for (const location of Object.values(locations)) {
      if (location?.partUri !== `/${MAIN_DOCX_PART}`) continue;
      const parent =
        anchorsByPath.get(location.elementPath) ?? new Set<string>();
      parent.add(location.anchorId);
      anchorsByPath.set(location.elementPath, parent);
    }

    const targets = requestedComments.map((comment) => {
      const path = paragraphPaths.get(comment.paragraphId);
      const candidates = path ? anchorsByPath.get(path) : undefined;
      if (candidates?.size !== 1)
        throw new Error(
          "A reviewed paragraph does not have an unambiguous Word anchor.",
        );
      const [anchor] = candidates;
      if (!anchor)
        throw new Error("A reviewed paragraph does not have a Word anchor.");
      return { ...comment, anchor };
    });
    const anchorInfos = session.getAnchorInfos(
      targets.map(({ anchor }) => anchor),
    );
    for (const target of targets) {
      if (
        anchorInfos[target.anchor]?.visibleText !==
        paragraphText.get(target.paragraphId)
      ) {
        throw new Error(
          "Word renders one reviewed paragraph differently, so its comments could not be placed safely.",
        );
      }
      const span = { start: target.start, length: target.end - target.start };
      const result = session.addComment(
        target.anchor,
        span,
        "LegalKit",
        escapeNote(target.comment),
        { initials: "LK" },
      );
      if (!result.success)
        throw new Error(
          "Word could not place a reviewed comment at its exact range.",
        );
    }
    return Uint8Array.from(session.save());
  } finally {
    session.close();
  }
}
