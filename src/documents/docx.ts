import { unzipSync } from "fflate";
import { SaxesParser } from "saxes";

export const MAIN_DOCX_PART = "word/document.xml";
const CONTENT_TYPES = "[Content_Types].xml";
const PACKAGE_RELATIONSHIPS = "_rels/.rels";
const MAIN_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const WORD_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);
const WORD_2010_NAMESPACE =
  "http://schemas.microsoft.com/office/word/2010/wordml";
const CONTENT_TYPE_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE_DOCUMENT_TYPES = new Set([
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument",
]);
const MAX_ARCHIVE_BYTES = 15 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 80 * 1024 * 1024;
const MAX_XML_BYTES = 6 * 1024 * 1024;
const MAX_ENTRIES = 2000;
const MAX_PARAGRAPHS = 6000;
const MAX_TEXT_LENGTH = 750000;
const WORD_REVISION_NAMES = new Set([
  "ins",
  "del",
  "moveFrom",
  "moveTo",
  "moveFromRangeStart",
  "moveToRangeStart",
]);
const BLOCKED_TEXT = new Set(["del", "moveFrom", "txbxContent"]);

export type DocxInput = Blob | Uint8Array | ArrayBuffer;

export interface ReviewParagraph {
  id: string;
  text: string;
}

export interface ReviewDocument {
  id: string;
  paragraphs: ReviewParagraph[];
  warnings: string[];
}

export const MAX_DOCX_BYTES = MAX_ARCHIVE_BYTES;

export async function readDocxBytes(
  input: DocxInput,
): Promise<Uint8Array<ArrayBuffer>> {
  const size = input instanceof Blob ? input.size : input.byteLength;
  if (size === 0 || size > MAX_ARCHIVE_BYTES) {
    throw new Error("Choose a nonempty .docx file no larger than 15 MiB.");
  }
  if (input instanceof Blob) return new Uint8Array(await input.arrayBuffer());
  return Uint8Array.from(
    input instanceof ArrayBuffer ? new Uint8Array(input) : input,
  );
}

function openPackage(bytes: Uint8Array) {
  const names = new Set<string>();
  let expectedBytes = 0;
  try {
    const parts = unzipSync(bytes, {
      filter(entry) {
        expectedBytes +=
          entry.compression === 0
            ? Math.max(entry.size, entry.originalSize)
            : entry.originalSize;
        if (names.has(entry.name))
          throw new Error("The archive contains duplicate part names.");
        names.add(entry.name);
        if (names.size > MAX_ENTRIES || expectedBytes > MAX_EXPANDED_BYTES) {
          throw new Error(
            "The expanded document exceeds the local review limit.",
          );
        }
        const selected = [
          CONTENT_TYPES,
          PACKAGE_RELATIONSHIPS,
          MAIN_DOCX_PART,
        ].includes(entry.name);
        if (
          selected &&
          (entry.originalSize > MAX_XML_BYTES ||
            (entry.compression === 0 && entry.size > MAX_XML_BYTES))
        ) {
          throw new Error(
            "A required document part exceeds the local review limit.",
          );
        }
        return selected;
      },
    });
    return { parts, names };
  } catch (error) {
    throw new Error("The .docx package could not be opened.", { cause: error });
  }
}

function xmlReader(): SaxesParser<{ xmlns: true }> {
  const parser = new SaxesParser({ xmlns: true });
  parser.on("doctype", () => {
    throw new Error(
      "A .docx XML part cannot contain a document type declaration.",
    );
  });
  return parser;
}

function decodeXml(bytes: Uint8Array): string {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

function checkDocumentType(
  contentTypes: Uint8Array,
  relationships: Uint8Array,
): void {
  const types = xmlReader();
  let isDocx = false;
  types.on("opentag", (tag) => {
    if (
      tag.uri === CONTENT_TYPE_NAMESPACE &&
      tag.local === "Override" &&
      tag.attributes.PartName?.value === `/${MAIN_DOCX_PART}`
    ) {
      isDocx = tag.attributes.ContentType?.value === MAIN_CONTENT_TYPE;
    }
  });
  types.write(decodeXml(contentTypes)).close();

  const links = xmlReader();
  let hasMainPart = false;
  links.on("opentag", (tag) => {
    if (
      tag.uri === RELATIONSHIPS_NAMESPACE &&
      tag.local === "Relationship" &&
      OFFICE_DOCUMENT_TYPES.has(tag.attributes.Type?.value ?? "") &&
      tag.attributes.TargetMode?.value !== "External"
    ) {
      hasMainPart =
        tag.attributes.Target?.value.replace(/^\//, "") === MAIN_DOCX_PART;
    }
  });
  links.write(decodeXml(relationships)).close();
  if (!isDocx || !hasMainPart) {
    throw new Error("Choose a standard, non-macro-enabled .docx document.");
  }
}

function parseDocumentXml(xml: string) {
  const parser = xmlReader();
  const paragraphs: ReviewParagraph[] = [];
  const paragraphPaths = new Map<string, string>();
  const elementPositions: number[] = [];
  let bodyDepth = 0;
  let depth = 0;
  let skipDepth = 0;
  let textDepth = 0;
  let documentNamespace = "";
  let hasBody = false;
  let hasSkippedContent = false;
  let hasRevisions = false;
  let paragraph:
    { depth: number; id: string; path: string; pieces: string[] } | undefined;
  let position = 0;
  let textLength = 0;

  parser.on("opentag", (tag) => {
    if (depth >= 128)
      throw new Error(
        "The document XML is nested too deeply for local review.",
      );
    elementPositions[depth] = (elementPositions[depth] ?? 0) + 1;
    depth++;
    if (depth === 1) {
      if (tag.local !== "document" || !WORD_NAMESPACES.has(tag.uri)) {
        throw new Error("This document has no Word document body.");
      }
      documentNamespace = tag.uri;
    }
    if (tag.uri !== documentNamespace) return;
    if (tag.local === "body" && depth === 2) {
      bodyDepth = depth;
      hasBody = true;
    }
    if (!bodyDepth || skipDepth) return;
    if (WORD_REVISION_NAMES.has(tag.local) || tag.local.endsWith("PrChange"))
      hasRevisions = true;
    if (BLOCKED_TEXT.has(tag.local)) {
      if (tag.local === "txbxContent") hasSkippedContent = true;
      skipDepth = depth;
      return;
    }
    if (
      tag.local === "drawing" ||
      tag.local === "pict" ||
      tag.local === "object" ||
      tag.local === "altChunk"
    ) {
      hasSkippedContent = true;
      skipDepth = depth;
      return;
    }
    if (tag.local === "p" && !paragraph) {
      position++;
      if (position > MAX_PARAGRAPHS)
        throw new Error(
          "The document contains too many paragraphs for local review.",
        );
      const paraId = Object.values(tag.attributes).find(
        (attribute) =>
          attribute.uri === WORD_2010_NAMESPACE && attribute.local === "paraId",
      )?.value;
      const sourceId =
        paraId && /^[a-f\d]{8}$/i.test(paraId)
          ? `-${paraId.toLowerCase()}`
          : "";
      const path = elementPositions.map((index) => `/*[${index}]`).join("");
      paragraph = { depth, id: `p${position}${sourceId}`, path, pieces: [] };
      return;
    }
    if (!paragraph) return;
    if (tag.local === "t") textDepth = depth;
    if (tag.local === "tab" || tag.local === "ptab")
      paragraph.pieces.push("\t");
    if (tag.local === "br" || tag.local === "cr") paragraph.pieces.push("\n");
    if (tag.local === "noBreakHyphen") paragraph.pieces.push("\u2011");
    if (tag.local === "softHyphen") paragraph.pieces.push("\u00ad");
  });
  const appendText = (value: string) => {
    if (textDepth && !skipDepth && paragraph) paragraph.pieces.push(value);
  };
  parser.on("text", appendText);
  parser.on("cdata", appendText);
  parser.on("closetag", () => {
    if (depth === textDepth) textDepth = 0;
    if (depth === skipDepth) skipDepth = 0;
    if (paragraph && depth === paragraph.depth) {
      const text = paragraph.pieces.join("");
      textLength += text.length;
      if (textLength > MAX_TEXT_LENGTH)
        throw new Error("The document text exceeds the local review limit.");
      if (text.trim()) {
        paragraphs.push({ id: paragraph.id, text });
        paragraphPaths.set(paragraph.id, paragraph.path);
      }
      paragraph = undefined;
    }
    if (depth === bodyDepth) bodyDepth = 0;
    elementPositions.length = depth;
    depth--;
  });
  parser.write(xml).close();
  if (!hasBody) throw new Error("This document has no Word document body.");
  if (paragraphs.length === 0)
    throw new Error("No reviewable text was found in the document body.");
  const warnings = [
    "Review shows body text, including table cells. Word formatting, page layout, and automatic numbering are outside this preview.",
  ];
  if (hasRevisions)
    warnings.push(
      "The document contains tracked changes. Review includes insertions and moved-to text and skips deleted and moved-from text.",
    );
  if (hasSkippedContent)
    warnings.push(
      "Some document content, such as drawings, images, objects, or text boxes, is outside the text review.",
    );
  return { paragraphs, warnings, paragraphPaths };
}

export function extractDocx(bytes: Uint8Array) {
  const { parts, names } = openPackage(bytes);
  const body = parts[MAIN_DOCX_PART];
  const contentTypes = parts[CONTENT_TYPES];
  const relationships = parts[PACKAGE_RELATIONSHIPS];
  if (!body || !contentTypes || !relationships) {
    throw new Error(
      "A required .docx part is missing. Choose a standard Word document.",
    );
  }
  checkDocumentType(contentTypes, relationships);
  const document = parseDocumentXml(decodeXml(body));
  if (
    Array.from(names).some((name) =>
      /^word\/(?:header\d+|footer\d+|footnotes|endnotes|comments\d*)\.xml$/.test(
        name,
      ),
    )
  ) {
    document.warnings.push(
      "Headers, footers, footnotes, endnotes, and existing comments are outside the body-text review.",
    );
  }
  return document;
}

export async function docxDocumentId(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const id = Array.from(new Uint8Array(digest), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
  return `sha256:${id}`;
}

/** Review a local file without retaining or uploading the original document bytes. */
export async function parseDocx(input: DocxInput): Promise<ReviewDocument> {
  const bytes = await readDocxBytes(input);
  const { paragraphs, warnings } = extractDocx(bytes);
  return { id: await docxDocumentId(bytes), paragraphs, warnings };
}
