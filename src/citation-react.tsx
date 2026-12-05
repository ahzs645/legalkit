import type { ReactNode } from "react";
import {
  formatCitationLabel,
  safePublisherUrl,
  type CitationReference,
} from "./citations.js";

export interface CitationSourceLinkProps {
  href?: string;
  children: ReactNode;
  className?: string;
}

export function CitationSourceLink({
  href,
  children,
  className,
}: CitationSourceLinkProps) {
  const destination = safePublisherUrl(href);
  if (!destination) return <>{children}</>;
  return (
    <a
      href={destination}
      className={className}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}

export interface CitationDetailsProps {
  citation: CitationReference;
  classes?: {
    source?: string;
    quote?: string;
    summary?: string;
    caveat?: string;
    meta?: string;
  };
  icon?: ReactNode;
  children?: ReactNode;
  summaryLabel?: string;
}

/** Display citation content inside the consuming app's card, dialog or disclosure. */
export function CitationDetails({
  citation,
  classes,
  icon,
  children,
  summaryLabel = "Summary.",
}: CitationDetailsProps) {
  const summaryClass =
    [classes?.quote, classes?.summary].filter(Boolean).join(" ") || undefined;
  return (
    <>
      <div className={classes?.source}>
        {icon}
        <span>{formatCitationLabel(citation)}</span>
      </div>
      {citation.quote &&
        (citation.quoteKind === "summary" ? (
          <div className={summaryClass}>
            <strong>{summaryLabel}</strong> {citation.quote}
          </div>
        ) : (
          <blockquote className={classes?.quote}>“{citation.quote}”</blockquote>
        ))}
      {citation.caveat && (
        <div className={classes?.caveat}>{citation.caveat}</div>
      )}
      {citation.fullCitation && (
        <div className={classes?.meta}>{citation.fullCitation}</div>
      )}
      {citation.sourceCurrentToISO && (
        <div className={classes?.meta}>
          Source current to {citation.sourceCurrentToISO}
        </div>
      )}
      {(citation.reviewedOnISO || citation.sourceStatus === "proposed") && (
        <div className={classes?.meta}>
          {citation.reviewedOnISO && `Reviewed ${citation.reviewedOnISO}`}
          {citation.reviewedOnISO &&
            citation.sourceStatus === "proposed" &&
            " · "}
          {citation.sourceStatus === "proposed" && "Proposed; not in force"}
        </div>
      )}
      {children}
    </>
  );
}
