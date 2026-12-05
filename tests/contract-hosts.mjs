import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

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
const browser = await chromium.launch({ executablePath: process.env.LEGALKIT_CHROMIUM || undefined })
try {
  for (const [name, url] of targets) {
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
      const review = JSON.parse(await readFile(await reviewFile.path(), 'utf8'))
      assert.match(JSON.stringify(review), /Termination for convenience/i)
      assert.ok(JSON.stringify(review).includes(note))
      assert.ok(review.paragraphs.flatMap(({ annotations }) => annotations).some(({ finding }) => finding?.packVersion === '2' && finding.status === 'review_required'))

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
      await page.reload()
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
      assert.deepEqual(errors, [])
      console.log(`${name}: verified jurisdiction-aware links, playbook evidence, replacement guard, review project restore, numbered comparison, and native Word exports.`)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
