import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

// Run against both local hosts. Societyer must be a Vite dev server with
// VITE_RUNTIME_MODE=local-indexeddb so its regular data adapter can seed the
// fixture into this test's isolated browser profile. Both URL variables accept
// the host origin or the exact pilot route. LEGALKIT_CHROMIUM is optional.
const testUrls = {
  pgmaps: process.env.LEGALKIT_PGMAPS_URL,
  societyer: process.env.LEGALKIT_SOCIETYER_URL,
}
assert.ok(testUrls.pgmaps && testUrls.societyer, 'Set LEGALKIT_PGMAPS_URL and LEGALKIT_SOCIETYER_URL.')
const timeout = 60_000
const producerFormat = 'legalkit-site-evidence/v1'
const privateMotionBody = 'Synthetic confidential deliberation supplied to the board fixture.'
const boardTitles = { approved: 'Pilot approval board meeting', draft: 'Pilot draft board meeting' }
const motionTitle = 'Approve pilot site'
const browserOptions = { executablePath: process.env.LEGALKIT_CHROMIUM || undefined }

function urlWithDefault(value, path) {
  const url = new URL(value)
  if (url.pathname === '/') url.pathname = path
  return url
}

function labeled(scope, name) {
  return scope.getByLabel(name, { exact: true })
}

function button(scope, name) {
  return scope.getByRole('button', { name, exact: true })
}

async function downloadJson(page, label, scope = page) {
  const target = button(scope, label)
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout }),
    target.click({ timeout }),
  ])
  const name = download.suggestedFilename()
  assert.match(name, /\.json$/i)
  const buffer = await readFile(await download.path())
  return { name, buffer, json: JSON.parse(buffer.toString('utf8')) }
}

async function uploadJson(scope, label, artifact) {
  const input = labeled(scope, label)
  await input.setInputFiles(artifact ? {
    name: artifact.name,
    mimeType: 'application/json',
    buffer: artifact.buffer,
  } : [])
}

async function selectByText(select, text) {
  const option = select.locator('option').filter({ hasText: text })
  await option.waitFor({ state: 'attached', timeout })
  await select.selectOption(await option.getAttribute('value'), { timeout })
}

async function seedSocietyer(page, sourceUrl, date) {
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(sourceUrl.hostname), 'Societyer fixture seeding requires a loopback URL.')
  const root = new URL('/app', sourceUrl)
  await page.goto(root.href, { waitUntil: 'domcontentloaded' })
  return page.evaluate(async ({ date, boardTitles, motionTitle, privateMotionBody }) => {
    const { localDataClient: client } = await import('/src/lib/localDataClient.ts')
    const { setStoredSocietyId } = await import('/src/hooks/useSociety.ts')
    const { societyId } = await client.mutation('society:createWorkspace', {
      name: 'LegalKit site evidence fixture society', jurisdictionCode: 'CA-BC', entityType: 'society',
    })
    setStoredSocietyId(societyId)
    const seed = {}
    for (const [status, title] of Object.entries(boardTitles)) {
      const meetingId = await client.mutation('meetings:create', {
        societyId, type: 'Board', title, scheduledAt: `${date}T19:00:00.000Z`, status: 'Held',
        electronic: false, attendeeIds: [],
      })
      const minutes = await client.query('minutes:getByMeeting', { meetingId })
      if (!minutes?._id) throw new Error(`Fixture meeting ${title} has no minutes`)
      await client.mutation('minutes:update', {
        id: minutes._id,
        patch: {
          motions: [{
            name: motionTitle,
            text: privateMotionBody,
            outcome: 'Carried',
            decidedBy: 'vote',
            votesFor: 4,
            votesAgainst: 0,
            abstentions: 0,
          }],
        },
      })
      if (status === 'approved') {
        await client.mutation('minutes:update', {
          id: minutes._id,
          patch: { approvedAt: date, approvedInMeetingId: meetingId },
        })
      }
      const saved = await client.query('minutes:getByMeeting', { meetingId })
      if (Boolean(saved?.approvedAt) !== (status === 'approved')) throw new Error(`Invalid fixture adoption state for ${title}`)
      seed[status] = { meetingId, minutesId: minutes._id }
    }
    return seed
  }, { date, boardTitles, motionTitle, privateMotionBody })
}

async function exportBoard(page, url, gis, fixture) {
  await page.goto(url.href, { waitUntil: 'domcontentloaded' })
  await uploadJson(page, 'GIS evidence file', gis)
  const board = {}
  for (const status of ['approved', 'draft']) {
    const meeting = labeled(page, 'Board meeting')
    await meeting.selectOption(fixture[status].meetingId, { timeout })
    await selectByText(labeled(page, 'Board motion'), motionTitle)
    await labeled(page, 'I reviewed the motion and confirm it applies to this site and boundary revision').check()
    const artifact = await downloadJson(page, 'Download board evidence')
    assert.equal(artifact.json.format, producerFormat)
    assert.equal(artifact.json.kind, 'board')
    assert.equal(artifact.json.status, status)
    assert.deepEqual(artifact.json.site, gis.json.site)
    assert.equal(artifact.json.source.access, 'restricted')
    assert.equal(artifact.json.linkBasis, 'reviewer_attested')
    assert.ok(artifact.json.source.recordId.startsWith(`${fixture[status].minutesId}:`), 'The export must cite seeded minutes')
    assert.ok(artifact.json.source.recordVersion.startsWith(status === 'approved' ? 'adopted:1:' : 'draft:'))
    assert.equal(artifact.json.source.url, undefined)
    if (status === 'approved') assert.match(artifact.json.decidedAt, /^\d{4}-\d{2}-\d{2}$/)
    else assert.equal(artifact.json.decidedAt, undefined)
    assert.ok(!artifact.buffer.toString('utf8').includes(privateMotionBody), 'Restricted motion text must stay out of the export')
    board[status] = artifact
  }
  return board
}

async function exportGis(page, url) {
  await page.goto(url.href, { waitUntil: 'domcontentloaded' })
  await button(page, 'Measure mapped overlap').click({ timeout })
  const artifact = await downloadJson(page, 'Download GIS evidence')
  const evidence = artifact.json
  assert.equal(evidence.format, producerFormat)
  assert.equal(evidence.kind, 'gis')
  assert.equal(evidence.status, 'measured')
  assert.equal(evidence.site.siteId, 'pgmaps:fish-culvert')
  assert.match(evidence.site.boundaryVersion, /^sha256:[a-f0-9]{64}$/)
  assert.equal(evidence.layer.id, 'statcan-csd')
  assert.equal(evidence.layer.version, 'lcsd000b26a_e')
  assert.equal(evidence.layer.asOf, '2026-01-01')
  assert.equal(evidence.area.name, 'Prince George')
  assert.equal(evidence.intersects, true)
  assert.ok(Math.abs(evidence.intersectionHectares - 268.859916) < 0.05)
  assert.equal(evidence.unit, 'ha')
  assert.equal(evidence.source.access, 'public')
  assert.equal(new URL(evidence.source.url).searchParams.get('scenario'), 'fish-culvert')
  assert.equal(evidence.geometry, undefined)
  return artifact
}

async function openReview(page) {
  const review = page.getByRole('region', { name: 'Site evidence review', exact: true })
  const disclosure = button(page, 'Review site evidence')
  if (await disclosure.count()) await disclosure.click({ timeout })
  await review.waitFor({ timeout })
  return review
}

async function evaluate(page, review, { gis, board, assessmentDate, expected, boundaryVersion, maxAge, reasons }) {
  await uploadJson(review, 'Board evidence', { ...board, name: `${board.json.status}-site-evidence.json` })
  await review.getByText(`${board.json.status}-site-evidence.json`, { exact: true }).waitFor({ timeout })
  await labeled(review, 'Site ID').fill(gis.json.site.siteId)
  await labeled(review, 'Current boundary revision').fill(boundaryVersion ?? gis.json.site.boundaryVersion)
  await labeled(review, 'Current layer revision').fill(gis.json.layer.version)
  await labeled(review, 'Review date').fill(assessmentDate)
  await labeled(review, 'Maximum layer age (days)').fill(maxAge ?? '')
  await button(review, 'Evaluate evidence').click({ timeout })

  for (const [finding, status] of Object.entries(expected)) {
    const card = review.locator(`article[data-finding="${finding}"][data-status="${status}"]`)
    await card.waitFor({ timeout })
    await card.getByText('Decision trace', { exact: true }).waitFor({ timeout })
  }
  const report = await downloadJson(page, 'Download findings', review)
  assert.equal(report.json.format, 'legalkit-findings/v1')
  assert.equal(report.json.producer, 'site-evidence-review')
  assert.equal(report.json.entries.length, 2)
  for (const [id, status] of [['mapped-area', expected.mappedArea], ['board-approval', expected.boardApproval]]) {
    const entry = report.json.entries.find((entry) => entry.id === id)
    const finding = entry?.finding
    assert.equal(finding?.status, status, id)
    assert.equal(finding.assessmentDate, assessmentDate)
    if (reasons?.[id]) assert.match(finding.summary, reasons[id])
    assert.ok(finding.trace.length > 0, `${id} should include a decision trace`)
    const evidence = id === 'mapped-area' ? gis.json : board.json
    assert.ok(entry.details.some((detail) => detail.value.includes(evidence.source.recordId)), `${id} must retain the downloaded evidence reference`)
  }
  assert.ok(!report.buffer.toString('utf8').includes(privateMotionBody), 'Restricted motion text must stay out of findings')
  return report.json
}

async function reviewScenarios(page, gis, board) {
  const review = await openReview(page)
  const utcDate = await page.evaluate(() => new Date().toISOString().slice(0, 10))
  assert.equal(await labeled(review, 'Review date').inputValue(), utcDate)
  await uploadJson(review, 'Current GIS evidence', gis)
  await review.getByText(gis.name, { exact: true }).waitFor({ timeout })
  const assessmentDate = [gis, board.approved, board.draft].map(({ json }) => json.source.recordedAt.slice(0, 10)).sort().at(-1)
  const bothTriggered = { mappedArea: 'condition_triggered', boardApproval: 'condition_triggered' }
  return {
    current: await evaluate(page, review, { gis, board: board.approved, assessmentDate, expected: bothTriggered }),
    stale: await evaluate(page, review, {
      gis, board: board.approved, assessmentDate,
      maxAge: '0',
      expected: { ...bothTriggered, mappedArea: 'outside_source_window' },
      reasons: { 'mapped-area': /older than .* age limit/i },
    }),
    boundary: await evaluate(page, review, {
      gis, board: board.approved, assessmentDate,
      boundaryVersion: `sha256:${'5'.repeat(64)}`,
      expected: { mappedArea: 'review_required', boardApproval: 'review_required' },
      reasons: { 'mapped-area': /site boundary has changed/i, 'board-approval': /site boundary has changed/i },
    }),
    draft: await evaluate(page, review, {
      gis, board: board.draft, assessmentDate,
      expected: { ...bothTriggered, boardApproval: 'review_required' },
      reasons: { 'board-approval': /marked draft/i },
    }),
  }
}

const pgmapsUrl = urlWithDefault(testUrls.pgmaps, '/dev/forestry/legal-review')
if (!pgmapsUrl.searchParams.has('scenario')) pgmapsUrl.searchParams.set('scenario', 'fish-culvert')
const societyerUrl = urlWithDefault(testUrls.societyer, '/app/motions/site-evidence')
const browser = await chromium.launch(browserOptions)
try {
  const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block', timezoneId: 'America/Vancouver' })
  try {
    const pgmaps = await context.newPage()
    const societyer = await context.newPage()
    const gis = await exportGis(pgmaps, pgmapsUrl)
    console.log('PGMaps exported the worked case GIS measurement.')
    const meetingDate = new Date(Date.parse(gis.json.source.recordedAt) - 86_400_000).toISOString().slice(0, 10)
    const fixture = await seedSocietyer(societyer, societyerUrl, meetingDate)
    const board = await exportBoard(societyer, societyerUrl, gis, fixture)
    console.log('Societyer exported approved and draft evidence from its seeded board minutes.')
    const pgmapsReports = await reviewScenarios(pgmaps, gis, board)
    const societyerReports = await reviewScenarios(societyer, gis, board)
    assert.deepEqual(pgmapsReports, societyerReports)
    console.log('Both hosts agreed on matching evidence, stale layer, different boundary and draft approval.')
  } finally {
    await context.close()
  }
} finally {
  await browser.close()
}
