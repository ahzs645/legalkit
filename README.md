# LegalKit

LegalKit is the shared TypeScript package for source-backed citations, rule findings and browser-local contract review in Societyer and PGMaps.

| Import | Use |
| --- | --- |
| `@ahzs645/legalkit/citations` | Citation references, publisher links and citation detection |
| `@ahzs645/legalkit/citation-react` | Shared citation details for each application's source preview |
| `@ahzs645/legalkit/rules` | Versioned findings with sources, evidence and evaluator traces |
| `@ahzs645/legalkit/municipal` | Dated PGMaps municipal screens as read-only findings with cited PDF pages and hashes |
| `@ahzs645/legalkit/predicates` | Three-valued predicate evaluation extracted from PGMaps |
| `@ahzs645/legalkit/site-evidence` | Versioned GIS and board evidence, validation, and the two-question pilot evaluator |
| `@ahzs645/legalkit/site-evidence-react` | Browser-local review of GIS and board evidence files |
| `@ahzs645/legalkit/site-evidence.css` | Styles for the site evidence interface |
| `@ahzs645/legalkit/documents` | DOCX review, deterministic clause dictionary, text comparison and Word redline generation |
| `@ahzs645/legalkit/contract-react` | Local document review interface |
| `@ahzs645/legalkit/contract.css` | Styles for the review interface |

Societyer evaluates governance obligations and dates. PGMaps evaluates its dated forestry rule packs against measured and reported facts. LegalKit gives both hosts a shared finding format. Each host retains its rule semantics, citations, storage and source-version selection. A keyword match in contract review flags text for a person to read.

## Build and consume

Use Node 24. `npm ci` installs the locked dependencies. `npm run check` type-checks, runs the unit tests and builds the package into `dist/`. `npm pack --dry-run` shows the consumer files.

The hosts pin this repo at `vendor/legalkit`. Build the submodule before the host checks or build. Keep the package exports pointed at the compiled `dist/`.

Contract review processes DOCX files in memory. Review exports can include snippets and personal notes. To enable Word export, stage Docxodus from its locked dependency using `node vendor/legalkit/scripts/stage-docxodus.mjs public/legalkit/docxodus`. Pass the deployed URL for that directory as `redlineWasmBasePath` to `ContractReview`. The runtime is served on the host's own origin and fetched when the user requests a Word export. Docxodus compares the accepted text of each input when creating a redline.

`ContractReview` draws its dropdowns as native selects. A host with its own select component passes `renderSelect`, which receives `{ value, options, onChange }` and returns only the control; the review keeps the label that names it. Pass `sample` to offer **Load sample contract**: a fabricated British Columbia services agreement and its amendment, built in the browser (`sampleContractFiles` from `@ahzs645/legalkit/documents`), which touches every dictionary category, two provincial citations, and a changed, an added and a removed clause.

Use **Save review project** to keep the notes, evidence, playbook rules, jurisdiction, and exact identities of both revisions in a local JSON file. To reopen it, choose **Open review project** and reattach the original Word files. LegalKit verifies their contents before restoring the review. The project file includes reviewer notes and excludes the DOCX bytes. Older per-document review JSON files can also be reopened.

The comparison aligns visible, unique clause numbers and unchanged text. Uncertain pairs appear as separate additions and removals. Word-native comparison still reads the original DOCX bytes. Test the export with your document templates before using it in a production review process.

The versioned dictionary and citation detector run offline. Use **Document jurisdiction** to resolve supported shorthand. Explicit foreign qualifiers and ambiguous matches stay unresolved. Explicit FAR references and supported Canadian legislation can link to publisher pages. Recognized Canadian neutral case citations are shown as unresolved because the browser review has no connected case-law provider.

Select a highlighted clause to open its playbook rule. Each category can have an editable instruction, evidence question, and source. Saving a change creates a new rule version. Earlier answers retain their original rule version and the current question asks for fresh evidence. Reports use the shared LegalKit finding format.

## Municipal screening reports

Use `municipalFindingsReport(screen, jurisdiction)` with the output of the PGMaps evaluator. Pass its result to `encodeFindingsReport` from `@ahzs645/legalkit/rules`. The existing findings reader accepts these reports. A comparison inside a baseline is a reference, and a discrepancy requires review. The report keeps the original screening status, cited page, observed date and PDF digest. The observation date cannot establish legal currency.

The adapter selects finding text and source fields. It omits the dedicated address, parcel identifier, geometry and project notes. Review finding text for site details before sharing. Keep editable project files private.

## Verify both apps

The contract tool is at `/app/agreements/review` in Societyer (with `/demo` prefixed in its demo) and `/dev/contract-review` in PGMaps. With the apps running, set `LEGALKIT_SOCIETYER_URL` and `LEGALKIT_PGMAPS_URL` to their full review URLs, then run `npm run test:browser` from this package. Use `npx playwright install chromium` or set `LEGALKIT_CHROMIUM` to an installed Chromium executable. The test uses fabricated contracts, checks the review export, and inspects the downloaded Word packages for comments and tracked edits.

## What travels between systems

| Format | Producers | Readers and purpose |
| --- | --- | --- |
| `legalkit-contract-project/v1` | Contract review in either app | Both contract routes reopen the two revisions, notes, playbook and evidence after the original DOCX files are reattached and verified. |
| `legalkit-contract-review/v1` | Contract review in either app | Both contract routes can import this one-document report and restore matching annotations. |
| `legalkit-findings/v1` | Societyer Compliance Obligations, PGMaps legal review and rules workbench, and contract review | Open **View findings report** in either contract route. The file is a read-only snapshot of citations, rule identity, evidence and traces plus context such as a nominal filing date or a forestry case. |
| `legalkit-site-evidence/v1` | PGMaps legal review and Societyer Motions | Either site evidence review can compare a GIS measurement and a board decision for the same site and boundary revision. The review exports its results as `legalkit-findings/v1`. |
| Native PGMaps review, facts, assessment and rule packs | PGMaps | PGMaps uses these files for editable map cases and reproducible evaluations. The original pack, date and facts remain available for replay. |
| Societyer rule packs and workspace data | Societyer | Societyer uses these for organization context, scheduled obligations and workflow decisions. |
| Annotated DOCX and tracked-change DOCX | Contract review in either app | Open in a Word-compatible editor to inspect comments or accept and reject revisions. The review project keeps the application's review state. |

The findings report exchanges results. It keeps each system's context and leaves editing and re-evaluation to its native formats. Source and rule IDs retain their meaning within the producing system and its rule-pack version. The browser test transfers contract state in both directions and opens findings from the actual Societyer and PGMaps legal workflows in the other app. `encodeFindingsReport` and `decodeFindingsReport` are available from `@ahzs645/legalkit/rules` for consumers that need the validated JSON format.

## GIS and board evidence pilot

1. In PGMaps, open a case in **Forestry → Legal review**. Use **Site evidence** to measure the case footprint against the named mapped area and download the GIS evidence. The snapshot carries the site and a boundary fingerprint, the source feature and layer edition, the measurement method and date, whether it intersects, and the overlap in hectares.
2. In Societyer, open **Site evidence** from **Motions**. Import the GIS file, choose a board motion for the site, verify the association, and download its board evidence. The snapshot carries record identifiers, dates, the site association and the recorded status. Keep the full statement in Societyer, where the source route enforces its permissions.
3. Open **Site evidence review** and use both files. Confirm the active boundary and layer edition for the review date. The intersection and approval are assessed separately. A changed boundary, a mismatched layer edition, a future-dated record, and a draft or superseded approval each have a review outcome. Set an age limit when the review calls for one.

The exported evidence files are supplied snapshots. Use their source references to check the records under the source system's permissions. A mapped intersection is a screening result, and an association attested in the pilot identifies the reviewer's link from the decision to the current site. The shared findings export preserves these distinctions.

To verify the pilot locally, run PGMaps and run Societyer's Vite development server with `VITE_RUNTIME_MODE=local-indexeddb`. Set `LEGALKIT_PGMAPS_URL` and `LEGALKIT_SOCIETYER_URL` to the local origins and run `npm run test:site-evidence:browser`. The Societyer test creates synthetic board records in an isolated browser store on loopback. The manual **Cross-app site evidence pilot** GitHub workflow takes the two host refs, checks their LegalKit submodule pins, builds the apps, and runs the same browser flow. Set `LEGALKIT_CHECKOUT_TOKEN` as a read-only Actions secret if a required submodule or ref needs it.

### Municipal review provenance

A PGMaps v2 export identifies the evaluator and rule data by SHA-256 in the pack version. The catalogue digest, observed source date and optional UTC map capture time are separate. An unsupported date can carry a scope notice only. Version 1 exports retain catalogue-based identification. These are advisory findings. Use the original PGMaps review with the matching pg-law revision to recalculate.
