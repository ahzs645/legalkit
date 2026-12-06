import { strToU8, zipSync } from "fflate";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// A fixed time keeps the sample's bytes, and so its document IDs, the same on every load,
// so a saved review project reattaches to a freshly loaded sample.
const SAMPLE_TIME = new Date("2026-01-01T00:00:00Z");

export const SAMPLE_ORIGINAL_NAME = "sample-services-agreement.docx";
export const SAMPLE_AMENDMENT_NAME = "sample-services-agreement-amended.docx";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function docx(paragraphs: readonly string[]): Uint8Array<ArrayBuffer> {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
  const relationships = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
  const body = paragraphs
    .map(
      (text) =>
        `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`,
    )
    .join("");
  const document = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
  return zipSync(
    {
      "[Content_Types].xml": strToU8(contentTypes),
      "_rels/.rels": strToU8(relationships),
      "word/document.xml": strToU8(document),
    },
    { mtime: SAMPLE_TIME },
  ) as Uint8Array<ArrayBuffer>;
}

/** The sample's clauses. The amendment lengthens the notice period, adds a clause and drops one. */
function clauses(amended: boolean): string[] {
  return [
    "SAMPLE SERVICES AGREEMENT (fabricated for demonstration; not legal advice)",
    "1. Services",
    "1.1 The Contractor will carry out the field survey and reporting services described in Schedule A.",
    "2. Warranties",
    "2.1 The Contractor warrants that the services will be performed with the care and skill of a qualified professional.",
    "2.2 The Contractor will carry out the services in accordance with the Forest and Range Practices Act, s. 21, and any permit that applies.",
    "3. Liability and indemnity",
    "3.1 The Contractor shall indemnify and hold harmless the Society against claims arising from the Contractor's negligence.",
    amended
      ? "3.2 Neither party is liable for consequential damages. The limitation of liability is twice the fees paid under this agreement."
      : "3.2 Neither party is liable for consequential damages. The limitation of liability is the fees paid under this agreement.",
    "4. Intellectual property",
    "4.1 Copyright in the reports passes to the Society on payment. The Contractor waives its moral rights in the reports.",
    ...(amended
      ? [
          "4.2 The Contractor may publish anonymised survey results with the Society's written consent.",
        ]
      : []),
    "5. Termination",
    `5.1 Either party may terminate for convenience on ${amended ? "sixty" : "thirty"} days' written notice.`,
    "5.2 The Society may terminate for cause if the Contractor does not remedy a breach within ten days of a notice to cure.",
    ...(amended
      ? []
      : [
          "5.3 On termination the Contractor will return all field equipment supplied by the Society.",
        ]),
    "6. Privacy",
    "6.1 Each party will handle personal information as the Personal Information Protection Act, s. 34, requires.",
    "7. Governing law and disputes",
    "7.1 The governing law is the law of British Columbia. Any dispute resolution will be by arbitration in Prince George.",
  ];
}

/**
 * A fabricated two-revision services agreement for trying contract review without a file of your
 * own: the original and an amendment, built in the browser as Word documents. Every dictionary
 * category and two British Columbia citations appear in it, and the amendment changes, adds and
 * removes a clause so the comparison has each kind of change.
 */
export function sampleContractFiles(): { original: File; amendment: File } {
  return {
    original: new File([docx(clauses(false))], SAMPLE_ORIGINAL_NAME, {
      type: DOCX_MIME,
      lastModified: SAMPLE_TIME.getTime(),
    }),
    amendment: new File([docx(clauses(true))], SAMPLE_AMENDMENT_NAME, {
      type: DOCX_MIME,
      lastModified: SAMPLE_TIME.getTime(),
    }),
  };
}
