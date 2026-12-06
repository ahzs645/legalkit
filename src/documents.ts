export { MAX_DOCX_BYTES, parseDocx } from "./documents/docx.js";
export type {
  DocxInput,
  ReviewDocument,
  ReviewParagraph,
} from "./documents/docx.js";
export {
  DEFAULT_CONTRACT_DICTIONARY,
  reviewContract,
} from "./documents/review.js";
export type {
  ContractDictionary,
  ContractReview,
  ReviewAnnotation,
} from "./documents/review.js";
export { compareContracts, createDocxRedline } from "./documents/compare.js";
export type {
  ContractChange,
  ContractComparison,
} from "./documents/compare.js";
export type {
  DocxEngineOptions,
  DocxEngineOptions as DocxRedlineOptions,
} from "./documents/docx-engine.js";
export {
  createAnnotatedDocx,
  MAX_WORD_REVIEW_COMMENTS,
} from "./documents/comments.js";
export type { WordReviewComment } from "./documents/comments.js";
export {
  SAMPLE_AMENDMENT_NAME,
  SAMPLE_ORIGINAL_NAME,
  sampleContractFiles,
} from "./documents/sample.js";
