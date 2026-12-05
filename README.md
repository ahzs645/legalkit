# LegalKit

LegalKit is the shared TypeScript package for source-backed citations, rule findings and browser-local contract review in Societyer and PGMaps.

| Import | Use |
| --- | --- |
| `@ahzs645/legalkit/citations` | Citation references, publisher links and citation detection |
| `@ahzs645/legalkit/citation-react` | Shared citation details for each application's source preview |
| `@ahzs645/legalkit/rules` | Versioned findings with sources, evidence and evaluator traces |
| `@ahzs645/legalkit/predicates` | Three-valued predicate evaluation extracted from PGMaps |
| `@ahzs645/legalkit/documents` | DOCX review, deterministic clause dictionary, text comparison and Word redline generation |
| `@ahzs645/legalkit/contract-react` | Local document review interface |
| `@ahzs645/legalkit/contract.css` | Styles for the review interface |

Societyer evaluates governance obligations and dates. PGMaps evaluates its dated forestry rule packs against measured and reported facts. LegalKit gives both hosts a shared finding format. Each host retains its rule semantics, citations, storage and source-version selection. A keyword match in contract review flags text for a person to read.

## Build and consume

Use Node 24. `npm ci` installs the locked dependencies. `npm run check` type-checks, runs the unit tests and builds the package into `dist/`. `npm pack --dry-run` shows the consumer files.

The hosts pin this repo at `vendor/legalkit`. Build the submodule before the host checks or build. Keep the package exports pointed at the compiled `dist/`.

Contract review processes DOCX files in memory. Review exports can include snippets and personal notes. To enable Word export, stage Docxodus from its locked dependency using `node vendor/legalkit/scripts/stage-docxodus.mjs public/legalkit/docxodus`. Pass the deployed URL for that directory as `redlineWasmBasePath` to `ContractReview`. The runtime is served on the host's own origin and fetched when the user requests a Word export. Docxodus compares the accepted text of each input when creating a redline.

Use **Save review project** to keep the notes, evidence, playbook rules, jurisdiction, and exact identities of both revisions in a local JSON file. To reopen it, choose **Open review project** and reattach the original Word files. LegalKit verifies their contents before restoring the review. The project file includes reviewer notes and excludes the DOCX bytes. Older per-document review JSON files can also be reopened.

The comparison aligns visible, unique clause numbers and unchanged text. Uncertain pairs appear as separate additions and removals. Word-native comparison still reads the original DOCX bytes. Test the export with your document templates before using it in a production review process.

The versioned dictionary and citation detector run offline. Use **Document jurisdiction** to resolve supported shorthand. Explicit foreign qualifiers and ambiguous matches stay unresolved. Explicit FAR references and supported Canadian legislation can link to publisher pages. Recognized Canadian neutral case citations are shown as unresolved because the browser review has no connected case-law provider.

Select a highlighted clause to open its playbook rule. Each category can have an editable instruction, evidence question, and source. Saving a change creates a new rule version. Earlier answers retain their original rule version and the current question asks for fresh evidence. Reports use the shared LegalKit finding format.

## Verify both apps

The contract tool is at `/app/agreements/review` in Societyer (with `/demo` prefixed in its demo) and `/dev/contract-review` in PGMaps. With the apps running, set `LEGALKIT_SOCIETYER_URL` and `LEGALKIT_PGMAPS_URL` to their full review URLs, then run `npm run test:browser` from this package. Use `npx playwright install chromium` or set `LEGALKIT_CHROMIUM` to an installed Chromium executable. The test uses fabricated contracts, checks the review export, and inspects the downloaded Word packages for comments and tracked edits.
