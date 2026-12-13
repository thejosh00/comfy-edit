import { afterEach, describe, expect, it, vi } from 'vitest'
import { initialRunState, type RunState } from '../../src/core/comfyEvents'
import { MAX_CONSECUTIVE_POLL_FAILURES, pollUntilDone } from '../../src/comfy/runner'

/** R48: the poll fails fast when ComfyUI is gone, and only then. */

const ID = 'p1'
const DONE = {
  [ID]: {
    outputs: { '9': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } },
    status: { status_str: 'success', completed: true, messages: [] },
  },
}
const RUNNING_QUEUE = { queue_running: [[0, ID, {}, {}, []]], queue_pending: [] }
const EMPTY_QUEUE = { queue_running: [], queue_pending: [] }

type Reply = Error | { status?: number; body: unknown }

/** Stub fetch with one scripted reply per call, separately for /history and /queue. */
function stubComfy(history: Reply[], queue: Reply[] = []) {
  const calls: string[] = []
  const next = (list: Reply[], last: Reply) => list.shift() ?? last
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url)
    const reply = url.includes('/queue') ? next(queue, { body: RUNNING_QUEUE }) : next(history, { body: {} })
    if (reply instanceof Error) throw reply
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 })
  })
  return calls
}

function poll() {
  let state: RunState = { ...initialRunState(), phase: 'running', promptId: ID }
  return pollUntilDone(
    ID,
    new AbortController().signal,
    () => state,
    (s) => (state = s),
    undefined,
    1,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('runner poll (R48)', () => {
  it('a single transient poll failure does not fail the run', async () => {
    stubComfy([new TypeError('Failed to fetch'), { body: {} }, { body: DONE }])
    await expect(poll()).resolves.toMatchObject({ filename: 'out.png' })
  })

  it('a success resets the failure count', async () => {
    const fail = new TypeError('Failed to fetch')
    const history: Reply[] = []
    for (let i = 0; i < 3; i++) history.push(fail, fail, { body: {} })
    history.push({ body: DONE })
    stubComfy(history)
    await expect(poll()).resolves.toMatchObject({ filename: 'out.png' })
  })

  it(`${MAX_CONSECUTIVE_POLL_FAILURES} failed polls in a row end the run with "Lost contact" and the last error`, async () => {
    stubComfy([
      new TypeError('Failed to fetch'),
      { status: 502, body: {} },
      { status: 504, body: {} },
    ])
    await expect(poll()).rejects.toThrow(
      'Lost contact with ComfyUI (last error: History request failed (504))',
    )
  })

  it('a prompt in neither /history nor /queue ends the run as gone', async () => {
    stubComfy([{ body: {} }, { body: {} }], [{ body: EMPTY_QUEUE }])
    await expect(poll()).rejects.toThrow('ComfyUI no longer has this job (restarted?)')
  })

  it('a prompt still pending in /queue keeps the run going', async () => {
    stubComfy(
      [{ body: {} }, { body: DONE }],
      [{ body: { queue_running: [[0, 'other', {}, {}, []]], queue_pending: [[1, ID, {}, {}, []]] } }],
    )
    await expect(poll()).resolves.toMatchObject({ filename: 'out.png' })
  })

  it('a job that finishes between the /history and /queue reads is not reported gone', async () => {
    stubComfy([{ body: {} }, { body: DONE }], [{ body: EMPTY_QUEUE }])
    await expect(poll()).resolves.toMatchObject({ filename: 'out.png' })
  })
})
