export interface CitationReference {
  /** Stable key in the consumer's source registry or in LegalKit's catalogue. */
  sourceId: string;
  instrument: string;
  jurisdiction?: string;
  provision?: string;
  publisherUrl?: string;
  label?: string;
  fullCitation?: string;
  quote?: string;
  quoteKind?: "summary" | "quotation";
  caveat?: string;
  /** An exact snippet on the publisher page, independent of the displayed summary or quote. */
  highlight?: string;
  pointInTimeUrl?: string;
  sourceCurrentToISO?: string;
  reviewedOnISO?: string;
  sourceStatus?: "in_force" | "registry_guidance" | "proposed";
}

export interface CitationMatch {
  /** Offsets into the original string, using JavaScript's UTF-16 code units. */
  start: number;
  end: number;
  text: string;
  reference: CitationReference;
}

export function formatCitationLabel(
  citation: Pick<CitationReference, "label" | "instrument" | "provision">,
): string {
  return (
    citation.label?.trim() ||
    [citation.instrument, citation.provision].filter(Boolean).join(" ")
  );
}

/** A publisher link must be an absolute HTTP(S) URL without embedded credentials. */
export function safePublisherUrl(href: string | undefined): string | undefined {
  if (!href) return undefined;
  const candidate = href.trim();
  const authority = candidate.match(/^https?:\/\/([^/?#]+)/i)?.[1];
  if (
    !authority ||
    authority.includes("@") ||
    /[\u0000-\u0020\u007f\\]/.test(candidate)
  )
    return undefined;
  try {
    const url = new URL(candidate);
    return url.hostname && !url.username && !url.password
      ? candidate
      : undefined;
  } catch {
    return undefined;
  }
}

function encodeFragmentSegment(text: string): string {
  return encodeURIComponent(text).replace(/-/g, "%2D");
}

/** Add a text fragment for a verified highlight or displayed quotation. */
export function citationHighlightUrl(
  citation: Pick<
    CitationReference,
    "publisherUrl" | "quote" | "quoteKind" | "highlight"
  >,
): string | undefined {
  const sourceUrl = safePublisherUrl(citation.publisherUrl);
  if (!sourceUrl) return undefined;

  const raw =
    citation.highlight ??
    (citation.quoteKind === "summary" ? undefined : citation.quote);
  const passage = raw?.replace(/\s+/g, " ").trim();
  if (!passage) return sourceUrl;

  try {
    let fragment: string;
    if (passage.length <= 220) {
      fragment = encodeFragmentSegment(passage);
    } else {
      const words = passage.split(" ");
      fragment = [words.slice(0, 8).join(" "), words.slice(-8).join(" ")]
        .map(encodeFragmentSegment)
        .join(",");
    }
    const hashAt = sourceUrl.indexOf("#");
    if (hashAt < 0) return `${sourceUrl}#:~:text=${fragment}`;
    const anchor = sourceUrl.slice(hashAt + 1).split(":~:", 1)[0];
    return `${sourceUrl.slice(0, hashAt)}#${anchor}:~:text=${fragment}`;
  } catch (error) {
    if (error instanceof URIError) return sourceUrl;
    throw error;
  }
}

/** Construct a section anchor on a BC Laws HTML document, including dated consolidations. */
export function bcLawsSectionUrl(documentUrl: string, section: string): string {
  const safeUrl = safePublisherUrl(documentUrl);
  if (!safeUrl || !/^\d+(?:\.\d+)*[a-z]?$/i.test(section)) return documentUrl;
  const url = new URL(safeUrl);
  if (
    !/^(?:www\.)?bclaws\.gov\.bc\.ca$/.test(url.hostname) ||
    !url.pathname.startsWith("/civix/document/")
  ) {
    return documentUrl;
  }
  if (/\/(?:xml|pdf)$/i.test(url.pathname)) return documentUrl;
  return `${safeUrl.split("#", 1)[0]}#section${section}`;
}

interface Instrument {
  id: string;
  title: string;
  jurisdiction: "CA-BC" | "CA";
  url: string;
  names: string;
  officialCitation: string;
  needsContext?: boolean;
}

export const CONTRACT_JURISDICTIONS = [
  { id: "auto", label: "Use explicit references" },
  { id: "CA-BC", label: "British Columbia" },
  { id: "CA", label: "Canada (federal)" },
  { id: "US", label: "United States" },
  { id: "other", label: "Other jurisdiction" },
] as const;
export type ContractJurisdiction = (typeof CONTRACT_JURISDICTIONS)[number]["id"];

const bc = "https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/";
const federal = "https://laws-lois.justice.gc.ca/eng/acts/";

const instruments: readonly Instrument[] = [
  {
    id: "bc.societies-act",
    title: "Societies Act",
    jurisdiction: "CA-BC",
    url: `${bc}15018_01`,
    names: "Societies Act",
    officialCitation: String.raw`S\.?B\.?C\.?\s+2015,?\s+c\.?\s*18`,
    needsContext: true,
  },
  {
    id: "bc.local-government-act",
    title: "Local Government Act",
    jurisdiction: "CA-BC",
    url: `${bc}r15001_00_multi`,
    names: "Local Government Act",
    officialCitation: String.raw`R\.?S\.?B\.?C\.?\s+2015,?\s+c\.?\s*1`,
    needsContext: true,
  },
  {
    id: "bc.community-charter",
    title: "Community Charter",
    jurisdiction: "CA-BC",
    url: `${bc}03026_00_multi`,
    names: "Community Charter",
    officialCitation: String.raw`S\.?B\.?C\.?\s+2003,?\s+c\.?\s*26`,
  },
  {
    id: "bc.frpa",
    title: "Forest and Range Practices Act",
    jurisdiction: "CA-BC",
    url: `${bc}02069_01`,
    names: "Forest and Range Practices Act|FRPA",
    officialCitation: String.raw`S\.?B\.?C\.?\s+2002,?\s+c\.?\s*69`,
  },
  {
    id: "bc.fppr",
    title: "Forest Planning and Practices Regulation",
    jurisdiction: "CA-BC",
    url: `${bc}14_2004`,
    names: "Forest Planning and Practices Regulation|FPPR",
    officialCitation: String.raw`B\.?C\.?\s+Reg\.?\s+14\s*/\s*2004`,
  },
  {
    id: "bc.water-sustainability-act",
    title: "Water Sustainability Act",
    jurisdiction: "CA-BC",
    url: `${bc}14015`,
    names: "Water Sustainability Act",
    officialCitation: String.raw`S\.?B\.?C\.?\s+2014,?\s+c\.?\s*15`,
  },
  {
    id: "bc.water-sustainability-regulation",
    title: "Water Sustainability Regulation",
    jurisdiction: "CA-BC",
    url: `${bc}36_2016`,
    names: "Water Sustainability Regulation",
    officialCitation: String.raw`B\.?C\.?\s+Reg\.?\s+36\s*/\s*2016`,
  },
  {
    id: "bc.pipa",
    title: "Personal Information Protection Act",
    jurisdiction: "CA-BC",
    url: `${bc}00_03063_01`,
    names: "Personal Information Protection Act|PIPA",
    officialCitation: String.raw`S\.?B\.?C\.?\s+2003,?\s+c\.?\s*63`,
    needsContext: true,
  },
  {
    id: "ca.criminal-code",
    title: "Criminal Code",
    jurisdiction: "CA",
    url: `${federal}C-46/FullText.html`,
    names: "Criminal Code",
    officialCitation: String.raw`R\.?S\.?C\.?\s+1985,?\s+c\.?\s*C-46`,
    needsContext: true,
  },
  {
    id: "ca.fisheries-act",
    title: "Fisheries Act",
    jurisdiction: "CA",
    url: `${federal}F-14/FullText.html`,
    names: "Fisheries Act",
    officialCitation: String.raw`R\.?S\.?C\.?\s+1985,?\s+c\.?\s*F-14`,
    needsContext: true,
  },
  {
    id: "ca.pipeda",
    title: "Personal Information Protection and Electronic Documents Act",
    jurisdiction: "CA",
    url: `${federal}P-8.6/FullText.html`,
    names:
      "Personal Information Protection and Electronic Documents Act|PIPEDA",
    officialCitation: String.raw`S\.?C\.?\s+2000,?\s+c\.?\s*5`,
  },
  {
    id: "ca.not-for-profit-corporations-act",
    title: "Canada Not-for-profit Corporations Act",
    jurisdiction: "CA",
    url: `${federal}C-7.75/FullText.html`,
    names: "Canada Not-for-profit Corporations Act",
    officialCitation: String.raw`S\.?C\.?\s+2009,?\s+c\.?\s*23`,
  },
];

const sectionNumber = String.raw`\d+(?:\.\d+)*[a-z]?`;
const subsection = String.raw`(?:\([\da-z.]+\))*`;
const sectionLabel = String.raw`(?:sections?\b|ss?\.|ss?\b|§{1,2})`;
const provision = String.raw`${sectionLabel}\s*${sectionNumber}${subsection}(?:\s*[–-]\s*(?:${sectionNumber}${subsection}|\([\da-z.]+\)))?(?!\w|\.\d)`;
const bcPrefix = String.raw`(?:British Columbia|B\.?C\.?)\s+`;

function instrumentPattern(instrument: Instrument): RegExp {
  const names = String.raw`\b(?:${instrument.names.replace(/ /g, "\\s+")})\b`;
  const jurisdictionPrefix =
    instrument.jurisdiction === "CA-BC"
      ? String.raw`(?<bc>${bcPrefix})?`
      : "";
  const titleWithForm = String.raw`(?:${names},?\s+)?(?<official>${instrument.officialCitation})\b`;
  return new RegExp(
    String.raw`\b(?:(?<before>${provision})\s+of\s+(?:the\s+)?)?${jurisdictionPrefix}(?:${titleWithForm}|${names})(?:\s*(?:(?:,|\bat\b)\s*)?(?<after>${provision}))?`,
    "gi",
  );
}

const instrumentPatterns = instruments.map((instrument) => ({
  instrument,
  pattern: instrumentPattern(instrument),
}));

const federalName = String.raw`(?:Canadian|Canada(?:['’]s)?|Federal Canadian)`;
const provincialName = String.raw`(?:British Columbia|B\.?C\.?)`;
const foreignName = String.raw`(?:Australia(?:n)?|AUS|Cth|New Zealand|N\.?Z\.?|United States|U\.?S\.?A?\.?|America(?:n)?|United Kingdom|U\.?K\.?|British|England|English|Scotland|Scottish|Ireland|Irish|India(?:n)?|South Africa(?:n)?|Singapore(?:an)?|Hong Kong|European Union|Alberta|Ontario|Manitoba|Saskatchewan|Quebec|Québec|New Brunswick|Nova Scotia|Newfoundland(?: and Labrador)?|Prince Edward Island|Yukon|Nunavut|Northwest Territories)`;
const federalQualifier = new RegExp(String.raw`\b${federalName}\s*$`, "i");
const provincialQualifier = new RegExp(String.raw`\b${provincialName}\s*$`, "i");
const foreignQualifier = new RegExp(String.raw`\b${foreignName}(?:['’]s)?\s*$`, "i");
const parentheticalQualifier = new RegExp(String.raw`^\s*\(\s*(?:(?<provincial>${provincialName})|(?<federal>${federalName})|(?<foreign>${foreignName}))\s*\)(?:\s*,?\s*(?<provision>${provision}))?`, "i");
const alternativeForm = new RegExp(String.raw`^(?:\s+\d{4}(?!\d)|[,]?\s+(?:[A-Z]\.?){1,8}\s+\d{4},?\s+c\.?\s*[\w.-]+)(?:\s*,?\s*(?<provision>${provision}))?`, "i");

function catalogReference(
  match: RegExpMatchArray,
  source: Instrument,
  jurisdiction: string | undefined,
  text: string,
): CitationMatch {
  const groups = match.groups;
  const start = match.index ?? 0;
  const end = start + match[0].length;
  const preceding = text.slice(Math.max(0, start - 55), start);
  const following = text.slice(end, end + 75);
  const foreign = foreignQualifier.exec(preceding);
  const canadian = federalQualifier.exec(preceding);
  const provincial = provincialQualifier.exec(preceding);
  const qualifier = foreign ?? canadian ?? provincial;
  const trailing = parentheticalQualifier.exec(following);
  const explicit = groups?.bc || provincial || trailing?.groups?.provincial ? "CA-BC"
    : canadian || trailing?.groups?.federal ? "CA" : undefined;
  const competingForm = trailing ? null : alternativeForm.exec(following);
  const sectionRef = groups?.before ?? groups?.after ?? trailing?.groups?.provision ?? competingForm?.groups?.provision;
  const context = explicit ?? jurisdiction;
  const matchStart = start - (qualifier?.[0].length ?? 0);
  const matchEnd = end + (trailing?.[0].length ?? competingForm?.[0].length ?? 0);
  const fullCitation = text.slice(matchStart, matchEnd);
  const conflictingCanadianQualifiers = (groups?.bc || provincial || trailing?.groups?.provincial) && (canadian || trailing?.groups?.federal);
  const incompatible = foreign || trailing?.groups?.foreign || conflictingCanadianQualifiers || explicit && explicit !== source.jurisdiction;
  const contextualMatch = source.jurisdiction === "CA" ? context === "CA" || context === "CA-BC" : context === "CA-BC";
  const unresolved = incompatible || (!groups?.official && (competingForm ||
    !explicit && (context === "US" || context === "other") ||
    source.needsContext && !contextualMatch));
  if (unresolved) {
    return { start: matchStart, end: matchEnd, text: fullCitation, reference: {
      sourceId: `unresolved.${source.id}`,
      instrument: source.title,
      ...(sectionRef ? { provision: sectionRef } : {}),
      fullCitation,
    } };
  }
  const section = sectionRef?.match(/\d+(?:\.\d+)*[a-z]?/i)?.[0];
  const publisherUrl =
    source.jurisdiction === "CA-BC" && section
      ? bcLawsSectionUrl(source.url, section)
      : source.url;
  return { start: matchStart, end: matchEnd, text: fullCitation, reference: {
    sourceId: source.id,
    instrument: source.title,
    jurisdiction: source.jurisdiction,
    ...(sectionRef ? { provision: sectionRef } : {}),
    publisherUrl,
    fullCitation,
  } };
}

function citationMatch(
  match: RegExpMatchArray,
  reference: CitationReference,
): CitationMatch {
  const start = match.index ?? 0;
  return { start, end: start + match[0].length, text: match[0], reference };
}

/** Recognize supported citation forms in local text. Citations without a known publisher stay unresolved. */
export function detectCitations(
  text: string,
  options: { jurisdiction?: string } = {},
): CitationMatch[] {
  const matches: CitationMatch[] = [];
  const farPattern =
    /\b(?:FAR|Federal Acquisition Regulation)(?:\s+(?:clause|section))?\s+(?:§\s*)?(52\.\d{3}-\d+)\b/gi;
  for (const match of text.matchAll(farPattern)) {
    const clause = match[1];
    if (!clause) continue;
    matches.push(
      citationMatch(match, {
        sourceId: `us.far.${clause}`,
        jurisdiction: "US",
        instrument: "Federal Acquisition Regulation",
        provision: clause,
        publisherUrl: `https://www.acquisition.gov/far/${clause}`,
        fullCitation: match[0],
      }),
    );
  }

  const casePattern =
    /\b(\d{4}\s+(SCC|CSC|FCA|CAF|FC|CF|BCCA|BCSC|BCPC|BCPCY|BCHRT|ABCA|ABKB|ABQB|ONCA|ONSC|QCCA|QCCS|CanLII)\s+\d+)\b(?:\s+at\s+paras?\.?\s+(\d+(?:\s*[–-]\s*\d+)?))?/g;
  for (const match of text.matchAll(casePattern)) {
    const [, neutral, court, paragraph] = match;
    if (!neutral || !court) continue;
    const canonical = neutral.replace(/\s+/g, " ");
    matches.push(
      citationMatch(match, {
        sourceId: `ca.case.${canonical.toLowerCase().replace(/ /g, "-")}`,
        jurisdiction: court.startsWith("BC") ? "CA-BC" : "CA",
        instrument: canonical,
        ...(paragraph ? { provision: `para. ${paragraph}` } : {}),
        fullCitation: match[0],
      }),
    );
  }

  for (const { instrument, pattern } of instrumentPatterns) {
    for (const match of text.matchAll(pattern)) {
      matches.push(catalogReference(
        match,
        instrument,
        options.jurisdiction,
        text,
      ));
    }
  }

  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  let lastEnd = 0;
  return matches.filter((match) => {
    if (match.start < lastEnd) return false;
    lastEnd = match.end;
    return true;
  });
}
