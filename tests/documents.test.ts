import { unzipSync, zipSync, strToU8, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import {
  compareContracts,
  createAnnotatedDocx,
  createDocxRedline,
  MAX_DOCX_BYTES,
  parseDocx,
  reviewContract,
} from "../src/documents.js";

const wordNamespace =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const types =
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const relations =
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';

function docx(body: string, extra: Record<string, string> = {}) {
  const files = {
    "[Content_Types].xml": types,
    "_rels/.rels": relations,
    "word/document.xml": `<word:document xmlns:word="${wordNamespace}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><word:body>${body}<word:sectPr/></word:body></word:document>`,
    ...extra,
  };
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([part, document]) => [
        part,
        strToU8(document),
      ]),
    ),
  );
}

function paragraph(safeXmlText: string) {
  return `<word:p><word:r><word:t>${safeXmlText}</word:t></word:r></word:p>`;
}

describe("local DOCX review", () => {
  it("extracts ordered paragraphs, keeps precise Unicode spans, and identifies the source bytes", async () => {
    const bytes = docx(
      '<word:p w14:paraId="00abcdef"><word:r><word:t>🧭 Under FAR 52.249-2, the Agency may terminate</word:t><word:br/></word:r>' +
        "<word:r><word:t>for convenience &amp; assert limitation of liability.</word:t></word:r></word:p>" +
        "<word:tbl><word:tr><word:tc>" +
        paragraph("No warranty applies") +
        "</word:tc></word:tr></word:tbl>",
      { "word/header1.xml": "<header>Hidden header</header>" },
    );
    const document = await parseDocx(bytes);
    const copy = await parseDocx(new Blob([Uint8Array.from(bytes)]));
    expect(copy.id).toBe(document.id);
    expect(document.id).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(document.paragraphs).toEqual([
      {
        id: "p1-00abcdef",
        text: "🧭 Under FAR 52.249-2, the Agency may terminate\nfor convenience & assert limitation of liability.",
      },
      { id: "p2", text: "No warranty applies" },
    ]);
    expect(document.warnings.join(" ")).toMatch(/Headers, footers/);

    const review = reviewContract(document);
    expect(review.dictionaryVersion).toBe("1.0.0");
    const annotations = review.paragraphs[0]!.annotations;
    expect(annotations.map((span) => span.text)).toEqual([
      "FAR 52.249-2",
      "terminate\nfor convenience",
      "limitation of liability",
    ]);
    expect(annotations[0]).toMatchObject({
      kind: "citation",
      url: "https://www.acquisition.gov/far/52.249-2",
    });
    const [first] = annotations;
    expect(first!.prefix).toBe("🧭 Under ");
    for (const annotation of annotations) {
      expect(
        document.paragraphs[0]!.text.slice(annotation.start, annotation.end),
      ).toBe(annotation.text);
    }
    expect(reviewContract(copy)).toEqual(review);
  });

  it("skips deleted and moved-from text and avoids matching partial words", async () => {
    const bytes = docx(
      "<word:p>" +
        "<word:del><word:r><word:delText>indemnify</word:delText></word:r></word:del>" +
        "<word:moveFrom><word:r><word:t>termination</word:t></word:r></word:moveFrom>" +
        "<word:ins><word:r><word:t>warrantying is independent of Warranty.</word:t></word:r></word:ins>" +
        "</word:p>",
    );
    const document = await parseDocx(bytes);
    expect(document.warnings.join(" ")).toMatch(/tracked changes/);
    expect(document.paragraphs.map((item) => item.text)).toEqual([
      "warrantying is independent of Warranty.",
    ]);
    expect(
      reviewContract(document).paragraphs[0]!.annotations.map(
        (span) => span.text,
      ),
    ).toEqual(["Warranty"]);
  });

  it("rejects oversized, incomplete, malformed, and macro-enabled inputs", async () => {
    await expect(parseDocx(new Uint8Array(MAX_DOCX_BYTES + 1))).rejects.toThrow(
      /15 MiB/,
    );
    await expect(parseDocx(strToU8("not a zip"))).rejects.toThrow(
      /could not be opened/,
    );
    await expect(
      parseDocx(zipSync({ "word/document.xml": strToU8("") })),
    ).rejects.toThrow(/part is missing/);
    await expect(parseDocx(docx("<word:p>"))).rejects.toThrow();
    const expandedPastLimit = docx(paragraph("a".repeat(6 * 1024 * 1024)));
    expect(expandedPastLimit.length).toBeLessThan(MAX_DOCX_BYTES);
    await expect(parseDocx(expandedPastLimit)).rejects.toThrow(
      /package could not be opened/,
    );
    const macroTypes = types.replace(
      "officedocument.wordprocessingml.document.main+xml",
      "ms-word.document.macroEnabled.main+xml",
    );
    await expect(
      parseDocx(
        docx(paragraph("active text"), { "[Content_Types].xml": macroTypes }),
      ),
    ).rejects.toThrow(/non-macro/);
    const unsafe = `<!DOCTYPE word:document [<!ENTITY item SYSTEM 'file:///tmp/settings'>]>`;
    await expect(
      parseDocx(
        docx(paragraph("active text"), { "word/document.xml": unsafe }),
      ),
    ).rejects.toThrow(/document type declaration/);
  });

  it("aligns unchanged paragraphs around additions and modifications", async () => {
    const original = await parseDocx(
      docx(
        paragraph("Opening") + paragraph("Payment is due in thirty days") + paragraph("Closing"),
      ),
    );
    const revised = await parseDocx(
      docx(
        paragraph("New preamble") +
          paragraph("Opening") +
          paragraph("Payment is due in sixty days") +
          paragraph("Closing"),
      ),
    );
    const change = compareContracts(original, revised);
    expect(change.complete).toBe(true);
    expect(change.changes).toEqual([
      { kind: "added", after: { id: "p1", text: "New preamble" } },
      {
        kind: "modified",
        before: { id: "p2", text: "Payment is due in thirty days" },
        after: { id: "p3", text: "Payment is due in sixty days" },
      },
    ]);
    expect(compareContracts(revised, revised).changes).toEqual([]);
  });

  it("aligns changed numbered clauses after an insertion and leaves duplicate numbers unpaired", async () => {
    const original = await parseDocx(docx(
      paragraph("4.1 The fee is $200.") + paragraph("4.2 Payment in thirty days.")
    ));
    const amended = await parseDocx(docx(
      paragraph("4.0 All prices are Canadian.") + paragraph("4.1 The fee is $250.") + paragraph("4.2 Payment in sixty days.")
    ));
    expect(compareContracts(original, amended).changes.map(({ kind, before, after }) => [kind, before?.text, after?.text])).toEqual([
      ["added", undefined, "4.0 All prices are Canadian."],
      ["modified", "4.1 The fee is $200.", "4.1 The fee is $250."],
      ["modified", "4.2 Payment in thirty days.", "4.2 Payment in sixty days."],
    ]);
    const duplicate = await parseDocx(docx(paragraph("4.1 A replacement.") + paragraph("4.1 Another replacement.")));
    expect(compareContracts(original, duplicate).changes.some(({ kind }) => kind === "modified")).toBe(false);
  });

  it("reports an incomplete comparison when the edit budget is exceeded", () => {
    const paragraphs = (text: string) =>
      Array.from({ length: 1100 }, (_, index) => ({
        id: `p${index}`,
        text: `${text} ${index}`,
      }));
    const result = compareContracts(
      { id: "original", paragraphs: paragraphs("original"), warnings: [] },
      { id: "revised", paragraphs: paragraphs("revised"), warnings: [] },
    );
    expect(result.complete).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/local review limit/);
  });

  it("writes native Word revisions in a new DOCX and leaves inputs intact", async () => {
    const original = docx(paragraph("Payment is due in thirty days."));
    const revised = docx(paragraph("Payment is due in sixty days."));
    const result = await createDocxRedline(original, revised);
    const wordXml = unzipSync(result)["word/document.xml"];
    expect(wordXml).toBeDefined();
    expect(strFromU8(wordXml!)).toMatch(/<(?:\w+:)?ins\b/);
    expect(strFromU8(wordXml!)).toMatch(/<(?:\w+:)?del\b/);
    expect((await parseDocx(result)).paragraphs[0]!.text).toBe(
      "Payment is due in sixty days.",
    );
    expect((await parseDocx(original)).paragraphs[0]!.text).toBe(
      "Payment is due in thirty days.",
    );
    expect((await parseDocx(revised)).paragraphs[0]!.text).toBe(
      "Payment is due in sixty days.",
    );
  }, 30000);

  it("round-trips the accepted views of a previously edited paragraph and a table cell", async () => {
    const table = (text: string) =>
      '<word:tbl><word:tblPr/><word:tblGrid><word:gridCol word:w="720"/></word:tblGrid><word:tr><word:tc>' +
      paragraph(text) +
      "</word:tc></word:tr></word:tbl>";
    const previousEdits =
      '<word:p><word:r><word:t xml:space="preserve">Liability is </word:t></word:r>' +
      '<word:del word:id="1" word:author="Earlier editor"><word:r><word:delText>uncapped</word:delText></word:r></word:del>' +
      '<word:ins word:id="2" word:author="Earlier editor"><word:r><word:t>capped</word:t></word:r></word:ins></word:p>';
    const original = docx(previousEdits + table("Payment after thirty days"));
    const revised = docx(
      paragraph("Liability is capped") + table("Payment after sixty days"),
    );
    const result = await createDocxRedline(original, revised);
    const { docxDiffAcceptRevisions, docxDiffRejectRevisions } =
      await import("docxodus/core");
    const bodyText = async (bytes: Uint8Array) =>
      (await parseDocx(bytes)).paragraphs.map((item) => item.text);
    expect(await bodyText(await docxDiffAcceptRevisions(result))).toEqual(
      await bodyText(revised),
    );
    expect(await bodyText(await docxDiffRejectRevisions(result))).toEqual(
      await bodyText(original),
    );
    const wordXml = strFromU8(unzipSync(result)["word/document.xml"]!);
    expect(wordXml).toMatch(/<(?:\w+:)?tbl\b/);
    expect(wordXml).not.toContain("Earlier editor");
  }, 30000);

  it("exports a native Word comment at the exact range even when paragraphs repeat", async () => {
    const text = "🧭 Consider warranty, then warranty.";
    const table =
      '<word:tbl><word:tblPr/><word:tblGrid><word:gridCol word:w="720"/></word:tblGrid><word:tr><word:tc>' +
      paragraph(text) +
      "</word:tc></word:tr></word:tbl>";
    const file = docx(paragraph(text) + table);
    const document = await parseDocx(file);
    const start = text.lastIndexOf("warranty");
    const target = {
      paragraphId: document.paragraphs[1]!.id,
      start,
      end: start + "warranty".length,
      text: "warranty",
      comment: "Verify [scope] before signing.",
    };
    const exported = unzipSync(
      await createAnnotatedDocx(file, document.id, [target]),
    );
    const body = strFromU8(exported["word/document.xml"]!);
    const comments = strFromU8(exported["word/comments.xml"]!);
    expect(body.split(/<(?:\w+:)?tbl\b/, 1)[0]).not.toContain(
      "commentRangeStart",
    );
    expect(body).toMatch(
      /Consider warranty, then <\/\w+:t><\/\w+:r><\w+:commentRangeStart[^>]*><\w+:r><\w+:t[^>]*>warranty<\/\w+:t><\/\w+:r><\w+:commentRangeEnd/s,
    );
    expect(comments).toContain("Verify [scope] before signing.");
    expect(unzipSync(file)["word/comments.xml"]).toBeUndefined();
    await expect(
      createAnnotatedDocx(file, "other-document", [target]),
    ).rejects.toThrow(/reviewed document has changed/);
    await expect(
      createAnnotatedDocx(file, document.id, [
        { ...target, text: "incorrect" },
      ]),
    ).rejects.toThrow(/reviewed quote has changed/);
  }, 30000);
});
