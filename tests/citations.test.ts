import { describe, expect, it } from "vitest";
import {
  bcLawsSectionUrl,
  citationHighlightUrl,
  detectCitations,
  formatCitationLabel,
  safePublisherUrl,
} from "../src/citations.js";

const societyAct =
  "https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/15018_01";

describe("publisher links", () => {
  it("allows exact external links and rejects relative, credentialed and non-web destinations", () => {
    expect(safePublisherUrl(`${societyAct}#section71`)).toBe(
      `${societyAct}#section71`,
    );
    expect(safePublisherUrl("http://example.org/law")).toBe(
      "http://example.org/law",
    );
    for (const unsafe of [
      undefined,
      "/law",
      "//example.org",
      "javascript:alert(1)",
      "data:text/html,x",
      "https:///example.org",
      "https://@example.org",
      "https://publisher.example@evil.example/law",
      "https://evil.example/a\nb",
      "https://example.org\\law",
    ]) {
      expect(safePublisherUrl(unsafe)).toBeUndefined();
      expect(
        citationHighlightUrl({ publisherUrl: unsafe, quote: "a passage" }),
      ).toBeUndefined();
    }
  });

  it("links exact quotations while retaining the section anchor and existing query", () => {
    const publisherUrl = `${societyAct}?a=b#section71:~:text=old`;
    expect(
      citationHighlightUrl({ publisherUrl, quote: "  Duty,\n day-to-day.  " }),
    ).toBe(`${societyAct}?a=b#section71:~:text=Duty%2C%20day%2Dto%2Dday.`);
    expect(
      citationHighlightUrl({
        publisherUrl,
        quote: "A paraphrase",
        quoteKind: "summary",
      }),
    ).toBe(publisherUrl);
    expect(
      citationHighlightUrl({
        publisherUrl,
        quote: "A paraphrase",
        quoteKind: "summary",
        highlight: "Exact wording",
      }),
    ).toBe(`${societyAct}?a=b#section71:~:text=Exact%20wording`);
    expect(citationHighlightUrl({ publisherUrl, quote: "\ud800" })).toBe(
      publisherUrl,
    );
  });

  it("uses short endpoint phrases for long text fragments", () => {
    const quote = [
      "The first eight words of the quotation appear",
      "more text ".repeat(32),
      "ends with the last eight words of the passage",
    ].join(" ");
    expect(citationHighlightUrl({ publisherUrl: societyAct, quote })).toBe(
      `${societyAct}#:~:text=The%20first%20eight%20words%20of%20the%20quotation%20appear,with%20the%20last%20eight%20words%20of%20the%20passage`,
    );
  });

  it("adds BC Laws anchors to current and point-in-time HTML without touching other publishers or formats", () => {
    const dated =
      "https://www.bclaws.gov.bc.ca/civix/document/id/consol1/consol1/96323_26?x=1#old";
    expect(bcLawsSectionUrl(dated, "45.1")).toBe(
      dated.replace("#old", "#section45.1"),
    );
    expect(bcLawsSectionUrl(societyAct, "Schedule 3")).toBe(societyAct);
    expect(bcLawsSectionUrl(`${societyAct}/xml`, "71")).toBe(
      `${societyAct}/xml`,
    );
    const otherPublisher = "https://notbclaws.gov.bc.ca/civix/document/test";
    expect(bcLawsSectionUrl(otherPublisher, "71")).toBe(otherPublisher);
  });

  it("formats the instrument and provision when a consumer label is absent", () => {
    expect(
      formatCitationLabel({ instrument: "Societies Act", provision: "s. 71" }),
    ).toBe("Societies Act s. 71");
    expect(
      formatCitationLabel({
        instrument: "Societies Act",
        provision: "s. 71",
        label: "Annual meetings",
      }),
    ).toBe("Annual meetings");
  });
});

describe("citation detection", () => {
  it("returns original offsets and publisher links for FAR clauses and recognized statutes", () => {
    const text =
      "📄 Under FAR 52.249-2; see Societies Act, S.B.C. 2015, c. 18, s. 71(1).";
    const matches = detectCitations(text);
    expect(matches.map(({ start, end }) => text.slice(start, end))).toEqual([
      "FAR 52.249-2",
      "Societies Act, S.B.C. 2015, c. 18, s. 71(1)",
    ]);
    expect(matches[0]?.reference).toMatchObject({
      jurisdiction: "US",
      publisherUrl: "https://www.acquisition.gov/far/52.249-2",
    });
    expect(matches[1]?.reference).toMatchObject({
      jurisdiction: "CA-BC",
      provision: "s. 71(1)",
      publisherUrl: `${societyAct}#section71`,
    });
  });

  it("uses supplied jurisdiction for an ambiguous name and respects explicit jurisdiction", () => {
    const text = "See s. 71 of the Societies Act and section 5 of PIPA.";
    expect(detectCitations(text).map(({ reference }) => reference.publisherUrl)).toEqual([undefined, undefined]);
    expect(
      detectCitations(text, { jurisdiction: "CA-BC" }).map(
        ({ reference }) => reference.provision,
      ),
    ).toEqual(["s. 71", "section 5"]);
    expect(
      detectCitations("See Alberta PIPA and Societies Act, RSA 2000, c S-14.", {
        jurisdiction: "CA-BC",
      }).map(({ reference }) => reference.publisherUrl),
    ).toEqual([undefined, undefined]);
    expect(
      detectCitations("British Columbia Societies Act, s. 71", {
        jurisdiction: "CA-AB",
      })[0]?.reference.publisherUrl,
    ).toBe(`${societyAct}#section71`);
    const qualified = "B.C. Societies Act, SBC 2015, c 18, s. 71";
    expect(detectCitations(qualified)[0]?.text).toBe(qualified);
  });

  it("leaves explicit foreign references unresolved even in a BC document", () => {
    const text = "Australian Criminal Code, s. 471.12 and New Zealand Fisheries Act 1996, s. 13.";
    const matches = detectCitations(text, { jurisdiction: "CA-BC" });
    expect(matches.map(({ text, reference }) => [text, reference.publisherUrl])).toEqual([
      ["Australian Criminal Code, s. 471.12", undefined],
      ["New Zealand Fisheries Act 1996, s. 13", undefined],
    ]);
    expect(detectCitations("Canadian Fisheries Act, s. 35", { jurisdiction: "US" })[0]?.reference.publisherUrl)
      .toContain("laws-lois.justice.gc.ca");
    expect(detectCitations("Fisheries Act, s. 35")[0]?.reference.publisherUrl).toBeUndefined();
    expect(detectCitations("Criminal Code (Australia), s. 471.12", { jurisdiction: "CA-BC" })[0]?.reference)
      .toMatchObject({ sourceId: "unresolved.ca.criminal-code", provision: "s. 471.12" });
    expect(detectCitations("Societies Act (BC), s. 71")[0]?.reference.publisherUrl).toBe(`${societyAct}#section71`);
  });

  it("recognizes Canadian federal citations and leaves court links unresolved", () => {
    const matches = detectCitations(
      "See RSC 1985, c C-46, s. 21 and 2020 SCC 5 at para. 8.",
    );
    expect(matches.map(({ reference }) => reference)).toEqual([
      expect.objectContaining({
        sourceId: "ca.criminal-code",
        provision: "s. 21",
        publisherUrl:
          "https://laws-lois.justice.gc.ca/eng/acts/C-46/FullText.html",
      }),
      expect.objectContaining({
        sourceId: "ca.case.2020-scc-5",
        instrument: "2020 SCC 5",
        provision: "para. 8",
      }),
    ]);
    expect(matches[1]?.reference.publisherUrl).toBeUndefined();
  });

  it("links the regulation catalogue identifier to the publisher's section", () => {
    const matches = detectCitations(
      "See the Forest Planning and Practices\nRegulation, B.C. Reg. 14/2004 at s. 64(1)(b).",
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.reference).toMatchObject({
      sourceId: "bc.fppr",
      provision: "s. 64(1)(b)",
      publisherUrl:
        "https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/14_2004#section64",
    });
  });
});
