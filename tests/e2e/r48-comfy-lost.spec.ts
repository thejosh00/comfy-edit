import { test, expect, type Page } from '@playwright/test'
import { join } from 'node:path'
import { T } from '../../src/testids'
import { advanceFake, configureFake, loadFixture, queuedGraphs, resetFake } from './helpers'

/**
 * R48: when ComfyUI goes away mid-run, say so within seconds instead of freezing
 * the progress bar until the run deadline.
 */

// Set to a directory to keep a screenshot of each error state (review evidence).
const SHOTS = process.env.R48_SCREENSHOT_DIR

async function startRun(page: Page, request: Parameters<typeof configureFake>[0]) {
  await configureFake(request, { mode: 'stepped' })
  await page.getByTestId(T.promptInput).fill('make it magenta')
  await page.getByTestId(T.btnRun).click()
  await expect.poll(async () => (await queuedGraphs(request)).length).toBe(1)
  await advanceFake(request)
  await expect(page.getByTestId(T.runStatus)).toHaveAttribute('data-phase', 'running')
}

test.describe('R48: fail fast when ComfyUI is lost', () => {
  // Short, so on a build without R48 the test fails quickly rather than waiting out the run.
  test.describe.configure({ timeout: 20_000 })

  test.beforeEach(async ({ page, request }) => {
    await resetFake(request)
    await page.goto('/')
    await loadFixture(page)
    await expect(page.getByTestId(T.editorCanvas)).toBeVisible()
  })

  test('ComfyUI stopped mid-run: the UI shows "Lost contact" within 10s', async ({
    page,
    request,
  }) => {
    await startRun(page, request)

    await configureFake(request, { down: true })

    const error = page.getByTestId(T.runError)
    await expect(error).toContainText('Lost contact with ComfyUI (last error:', { timeout: 10_000 })
    await expect(page.getByTestId(T.runStatus)).toHaveAttribute('data-phase', 'error')
    await expect(page.getByTestId(T.btnRun)).toBeEnabled()
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'lost-contact-after.png') })
  })

  test('ComfyUI restarted mid-run: the UI shows "no longer has this job"', async ({
    page,
    request,
  }) => {
    await startRun(page, request)

    // The fake's reset forgets every job, exactly as a restarted ComfyUI does.
    await resetFake(request)

    const error = page.getByTestId(T.runError)
    await expect(error).toContainText('ComfyUI no longer has this job (restarted?)', {
      timeout: 10_000,
    })
    await expect(page.getByTestId(T.btnRun)).toBeEnabled()
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'job-gone-after.png') })
  })
})
