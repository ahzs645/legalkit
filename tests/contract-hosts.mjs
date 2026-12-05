import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { decodeFindingsReport } from '../dist/rules.js'

const targets = Object.entries({ Societyer: process.env.LEGALKIT_SOCIETYER_URL, PGMaps: process.env.LEGALKIT_PGMAPS_URL })
  .filter(([, url]) => url)
if (!targets.length) throw new Error('Set LEGALKIT_SOCIETYER_URL or LEGALKIT_PGMAPS_URL to the full contract review URL.')

function contract(noticePeriod, inserted = false) {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`
  const relationships = `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`
  const document = `<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        ${inserted ? '<w:p><w:r><w:t>4.0 All prices are Canadian.</w:t></w:r></w:p>' : ''}
        <w:p><w:r><w:t>4.1 Termination for convenience</w:t></w:r></w:p>
        <w:p><w:r><w:t>4.2 The Government may give ${noticePeriod} days written notice under FAR 52.249-2.</w:t></w:r></w:p>
        <w:p><w:r><w:t>The Contractor shall indemnify the Government.</w:t></w:r></w:p>
        <w:p><w:r><w:t>See Societies Act, s. 71 and Australian Criminal Code, s. 471.12.</w:t></w:r></w:p>
        <w:p><w:r><w:t>See Fisheries Act (New Zealand), s. 13.</w:t></w:r></w:p>
        <w:sectPr/>
      </w:body>
    </w:document>`
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(relationships),
    'word/document.xml': strToU8(document),
  }, { mtime: new Date('2026-01-01T00:00:00Z') }))
}

const mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const reportInput = (page) => page.getByLabel('Open findings report')

async function openFindings(page, buffer, title) {
  await page.getByText('View findings report', { exact: true }).click()
  await reportInput(page).setInputFiles({ name: 'findings.json', mimeType: 'application/json', buffer })
  const panel = page.getByRole('region', { name: 'Findings report' })
  await panel.getByRole('heading', { name: title, exact: true }).waitFor()
  return panel
}

async function findingsDownload(page, label) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: label, exact: true }).click()])
  return readFile(await file.path())
}

const browser = await chromium.launch({ executablePath: process.env.LEGALKIT_CHROMIUM || undefined })
try {
  for (const [index, [name, url]] of targets.entries()) {
    const [destination, destinationUrl] = targets[(index + 1) % targets.length]
    const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' })
    try {
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(url)
      await page.getByRole('heading', { name: 'Contract review', exact: true }).waitFor({ timeout: 60_000 })

      const requestsAfterImport = []
      page.on('request', (request) => requestsAfterImport.push(request))
      const original = { name: 'original.docx', mimeType, buffer: contract('thirty') }
      const amendment = { name: 'amendment.docx', mimeType, buffer: contract('sixty', true) }
      const originalInput = page.getByLabel('Original Word document')
      const amendedInput = page.getByLabel('Amended Word document')
      await originalInput.setInputFiles(original)
      await page.locator('a[href="https://www.acquisition.gov/far/52.249-2"]').first().waitFor()
      await page.getByLabel('Document jurisdiction').selectOption('CA-BC')
      await page.locator('.lkcr-document a[href$="15018_01#section71"]').waitFor()
      await page.getByRole('button', { name: /Australian Criminal Code, s\. 471\.12/ }).click()
      await page.getByText('Source link unavailable', { exact: true }).waitFor()
      await page.getByRole('button', { name: /Fisheries Act \(New Zealand\), s\. 13/ }).click()
      await page.getByText('Source link unavailable', { exact: true }).waitFor()
      await page.getByRole('button', { name: /Termination: Termination for convenience/i }).first().click()
      const playbook = page.getByRole('region', { name: 'Clause playbook' })
      await playbook.getByRole('button', { name: 'Edit clause rule' }).click()
      await playbook.getByLabel('Rule title').fill('Verify written notice')
      await playbook.getByLabel('Evidence question').fill('Has written notice been verified?')
      await playbook.getByLabel('Source link (optional)').fill('https://www.acquisition.gov/far/52.249-2')
      await playbook.getByRole('button', { name: 'Save clause rule' }).click()
      await playbook.getByText('Version 2').waitFor()
      await playbook.getByText('Evidence needed').waitFor()
      await playbook.getByLabel('Has written notice been verified?').selectOption('false')
      await playbook.getByText('Follow-up needed').waitFor()
      const note = 'Confirm the written notice period'
      await page.getByLabel('Reviewer note').fill(note)
      await page.getByRole('button', { name: 'Mark reviewed', exact: true }).first().click()

      const [reviewFile] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Download review', exact: true }).click(),
      ])
      const reviewBuffer = await readFile(await reviewFile.path())
      const review = JSON.parse(reviewBuffer.toString('utf8'))
      assert.match(JSON.stringify(review), /Termination for convenience/i)
      assert.ok(JSON.stringify(review).includes(note))
      assert.ok(review.paragraphs.flatMap(({ annotations }) => annotations).some(({ finding }) => finding?.packVersion === '2' && finding.status === 'review_required'))
      const clauseReport = await findingsDownload(page, 'Download clause findings')
      const clauseSnapshot = decodeFindingsReport(clauseReport.toString('utf8'))
      assert.equal(clauseSnapshot.producer, 'contract-review')
      assert.ok(clauseSnapshot.entries.some(({ finding }) => finding.packVersion === '2' && finding.evidence.supplied.some(({ value }) => value === false)))

      const [annotatedFile] = await Promise.all([
        page.waitForEvent('download', { timeout: 90_000 }),
        page.getByRole('button', { name: 'Download annotated Word', exact: true }).click(),
      ])
      const annotated = unzipSync(await readFile(await annotatedFile.path()))
      assert.match(strFromU8(annotated['word/document.xml']), /<(?:\w+:)?commentRangeStart\b/)
      assert.ok(strFromU8(annotated['word/comments.xml']).includes(note))

      await amendedInput.setInputFiles(amendment)
      await page.locator('.lkcr-changes li').filter({ hasText: '4.0 All prices are Canadian.' }).getByText('Added', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Amendment', exact: true }).click()
      await page.getByLabel('Reviewer note').fill('Amended notice still needs sign-off')
      await page.getByRole('button', { name: 'Original', exact: true }).click()

      const confirmation = page.waitForEvent('dialog')
      await originalInput.setInputFiles({ ...original, buffer: contract('ninety') })
      const dialog = await confirmation
      assert.match(dialog.message(), /Replace the original/)
      await dialog.dismiss()
      assert.equal(await page.getByLabel('Reviewer note').inputValue(), note)

      const [project] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Save review project' }).click(),
      ])
      const projectBuffer = await readFile(await project.path())
      await page.goto(destinationUrl)
      await page.getByLabel('Open review project').setInputFiles({ name: 'review-project.json', mimeType: 'application/json', buffer: projectBuffer })
      await page.getByText('Reattach original.docx', { exact: true }).waitFor()
      await originalInput.setInputFiles({ ...original, buffer: contract('ninety') })
      await page.getByRole('alert').filter({ hasText: 'This file differs from the saved original' }).waitFor()
      await originalInput.setInputFiles(original)
      await amendedInput.setInputFiles(amendment)
      await page.getByRole('button', { name: 'Amendment', exact: true }).click()
      assert.equal(await page.getByLabel('Reviewer note').inputValue(), 'Amended notice still needs sign-off')
      await page.getByRole('button', { name: 'Original', exact: true }).click()
      assert.equal(await page.getByLabel('Reviewer note').inputValue(), note)
      assert.equal(await page.getByLabel('Document jurisdiction').inputValue(), 'CA-BC')
      await playbook.getByText('Verify written notice', { exact: true }).waitFor()
      await playbook.getByText('Follow-up needed').waitFor()
      await page.getByRole('button', { name: 'Compare', exact: true }).click()
      const [redline] = await Promise.all([
        page.waitForEvent('download', { timeout: 90_000 }),
        page.getByRole('button', { name: 'Download Word redline', exact: true }).click(),
      ])
      assert.match(redline.suggestedFilename(), /\.docx$/)
      const xml = strFromU8(unzipSync(await readFile(await redline.path()))['word/document.xml'])
      assert.match(xml, /<(?:\w+:)?ins\b/)
      assert.match(xml, /<(?:\w+:)?del\b/)
      assert.match(xml, /sixty/)
      assert.match(xml, /thirty/)
      assert.ok(requestsAfterImport.some((request) => new URL(request.url()).pathname.endsWith('/_framework/dotnet.js')))
      assert.ok(requestsAfterImport.every((request) => !request.postData()?.includes('shall indemnify')))
      await page.getByLabel('Open review project').setInputFiles({ name: 'legacy-review.json', mimeType: 'application/json', buffer: reviewBuffer })
      await page.getByText('Reattach original.docx', { exact: true }).waitFor()
      await originalInput.setInputFiles(original)
      await page.getByLabel('Reviewer note').waitFor()
      assert.equal(await page.getByLabel('Reviewer note').inputValue(), note)
      assert.equal(await page.getByRole('button', { name: 'Amendment', exact: true }).count(), 0)
      const clausePanel = await openFindings(page, clauseReport, clauseSnapshot.title)
      await clausePanel.getByText('Verify written notice · Review required', { exact: true }).click()
      await clausePanel.getByText('Has written notice been verified? · false', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
      console.log(`${name} → ${destination}: verified review-project and per-document JSON transfer, playbook evidence, numbered comparison, and native Word exports.`)
    } finally {
      await context.close()
    }
  }

  const societyer = targets.find(([name]) => name === 'Societyer')?.[1]
  const pgmaps = targets.find(([name]) => name === 'PGMaps')?.[1]
  if (societyer && pgmaps) {
    const page = await browser.newPage({ acceptDownloads: true, serviceWorkers: 'block' })
    const obligationsUrl = new URL(societyer)
    obligationsUrl.pathname = obligationsUrl.pathname.replace(/\/agreements\/review\/?$/, '/compliance-obligations')
    await page.goto(obligationsUrl.href)
    const obligations = await findingsDownload(page, 'Download obligation findings')
    const societyerReport = decodeFindingsReport(obligations.toString('utf8'))
    assert.equal(societyerReport.producer, 'societyer')
    const agm = societyerReport.entries.find(({ finding }) => finding.title === 'Calendar-year AGM deadline')
    assert.ok(agm?.details.some(({ label, value }) => label === 'Nominal date' && /^\d{4}-\d\d-\d\d$/.test(value)))
    assert.ok(agm.finding.citations.some(({ publisherUrl }) => publisherUrl?.endsWith('#section71')))
    await page.goto(pgmaps)
    const obligationPanel = await openFindings(page, obligations, societyerReport.title)
    await obligationPanel.getByText('Calendar-year AGM deadline · Reference', { exact: true }).click()
    const openedObligation = obligationPanel.locator('.lkcr-finding-entry[open]')
    await openedObligation.getByText('Nominal date', { exact: true }).waitFor()
    await openedObligation.getByText(agm.details.find(({ label }) => label === 'Nominal date').value, { exact: true }).waitFor()

    const forestryUrl = new URL(pgmaps)
    forestryUrl.pathname = forestryUrl.pathname.replace(/\/dev\/contract-review\/?$/, '/dev/forestry/legal-review')
    forestryUrl.search = '?scenario=omineca-block'
    await page.goto(forestryUrl.href)
    await page.getByTestId('legal-review-case').waitFor()
    await page.getByRole('button', { name: 'Save & export' }).click()
    const forestry = await findingsDownload(page, 'Download case findings')
    const pgmapsReport = decodeFindingsReport(forestry.toString('utf8'))
    const raised = pgmapsReport.entries.find(({ finding }) => finding.evidence.supplied.some(({ value }) => value === 63) && finding.status === 'review_required')
    assert.equal(pgmapsReport.producer, 'pgmaps')
    assert.ok(raised?.finding.trace.some(({ phase }) => phase === 'condition'))
    assert.ok(raised.finding.citations.length)
    const nativeReview = await findingsDownload(page, 'Download review file')
    assert.equal(JSON.parse(nativeReview.toString('utf8')).format, 'pgmaps-legal-review/v1')
    await page.goto(societyer)
    const forestryPanel = await openFindings(page, forestry, pgmapsReport.title)
    if (pgmapsReport.entries.indexOf(raised) >= 25) {
      for (let next = 0; next < Math.floor(pgmapsReport.entries.indexOf(raised) / 25); next++) {
        await forestryPanel.getByRole('button', { name: 'Next findings' }).click()
      }
    }
    await forestryPanel.getByText(`${raised.finding.title} · Review required`, { exact: true }).first().click()
    await forestryPanel.locator('.lkcr-finding-entry[open]').getByRole('list', { name: 'Evidence' }).getByText(/63/).first().waitFor()

    const workbench = new URL(pgmaps)
    workbench.pathname = workbench.pathname.replace(/\/dev\/contract-review\/?$/, '/dev/legal-rules')
    workbench.search = '?tab=review'
    await page.goto(workbench.href)
    const assessed = decodeFindingsReport((await findingsDownload(page, 'Download assessment findings')).toString('utf8'))
    assert.equal(assessed.producer, 'pgmaps')
    assert.ok(assessed.entries.length > 0)
    console.log('Shared findings exchange: exported actual Societyer obligations, PGMaps cases and workbench assessments, and read them across hosts. The native PGMaps review format is preserved.')
    await page.close()
  }
} finally {
  await browser.close()
}
