import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const targets = Object.entries({ Societyer: process.env.LEGALKIT_SOCIETYER_URL, PGMaps: process.env.LEGALKIT_PGMAPS_URL })
  .filter(([, url]) => url)
if (!targets.length) throw new Error('Set LEGALKIT_SOCIETYER_URL or LEGALKIT_PGMAPS_URL to the full contract review URL.')

function contract(noticePeriod) {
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
        <w:p><w:r><w:t>4.2 Termination for convenience</w:t></w:r></w:p>
        <w:p><w:r><w:t>The Government may give ${noticePeriod} days written notice under FAR 52.249-2.</w:t></w:r></w:p>
        <w:p><w:r><w:t>The Contractor shall indemnify the Government.</w:t></w:r></w:p>
        <w:sectPr/>
      </w:body>
    </w:document>`
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(relationships),
    'word/document.xml': strToU8(document),
  }))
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
      await page.getByLabel('Original Word document').setInputFiles({ name: 'original.docx', mimeType, buffer: contract('thirty') })
      await page.locator('a[href="https://www.acquisition.gov/far/52.249-2"]').first().waitFor()
      await page.getByRole('button', { name: /Termination: Termination for convenience/i }).first().click()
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

      const [annotatedFile] = await Promise.all([
        page.waitForEvent('download', { timeout: 90_000 }),
        page.getByRole('button', { name: 'Download annotated Word', exact: true }).click(),
      ])
      const annotated = unzipSync(await readFile(await annotatedFile.path()))
      assert.match(strFromU8(annotated['word/document.xml']), /<(?:\w+:)?commentRangeStart\b/)
      assert.ok(strFromU8(annotated['word/comments.xml']).includes(note))

      await page.getByLabel('Amended Word document').setInputFiles({ name: 'amendment.docx', mimeType, buffer: contract('sixty') })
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
      console.log(`${name}: verified source link, annotation, JSON review, native Word comment, and tracked edit export.`)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
