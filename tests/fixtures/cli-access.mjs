// Optional integration check with an installed Codex CLI. The model endpoint
// is a local, scripted SSE server. Use a fresh home and no account or API key.
// The requested commands write constants only inside the test's temporary home.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { setTimeout as pause } from 'node:timers/promises'

const cli = process.argv[2]
assert(cli && isAbsolute(cli), 'Supply an absolute path to the Codex executable')
const root = mkdtempSync(join(tmpdir(), 'folio-cli-'))
const home = join(root, 'codex')
mkdirSync(home)
const bundled = join(root, 'reader.cjs')
buildSync({
  stdin: {
    contents:
      "export { Codex } from './src/main/codex'; export { WritingSession } from './src/main/writing'",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundled,
})
const { Codex, WritingSession } = createRequire(import.meta.url)(bundled)
let mode, count, complete
const output = () => join(root, mode + '.txt')
const started = join(root, 'started.txt')
const sampleWrite = (file) =>
  process.platform === 'win32'
    ? "Set-Content -NoNewline -Value sample -LiteralPath '" + file.replaceAll("'", "''") + "'"
    : "printf sample > '" + file.replaceAll("'", "'\\''") + "'"
const server = createServer(async (req, res) => {
  for await (const _ of req) {
    /* Synthetic input only. */
  }
  if (req.method !== 'POST' || !req.url.endsWith('/responses')) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' })
  const emit = (type, fields) =>
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n')
  const response = {
    id: 'resp_' + mode + ++count,
    object: 'response',
    status: 'in_progress',
    output: [],
  }
  const call = (name, args) => ({
    type: 'function_call',
    name,
    id: 'fc' + count,
    call_id: 'call' + count,
    arguments: JSON.stringify(args),
  })
  const delay = process.platform === 'win32' ? 'Start-Sleep -Seconds 3' : 'sleep 3'
  const cmd =
    mode === 'interrupt'
      ? [sampleWrite(started), delay, sampleWrite(output())].join('; ')
      : sampleWrite(output())
  // Deliberately request a command even when it is absent from the model's
  // tool catalog. Only a granted chat should be able to run it.
  const item =
    count === 1
      ? call('exec_command', { cmd, login: false })
      : count === 2
        ? mode === 'visual'
          ? call('html_render', { title: 'Square', html: '<b>9</b>' })
          : mode === 'full'
            ? call('add_note', { reference: 1, text: 'Synthetic note' })
            : mode === 'reattach'
              ? call('update_note', { note: 1, reference: 1 })
              : mode === 'document'
                ? call('read_attachment', { reference: 1, first: 2 })
                : call('read_pages', { first: 1 })
        : {
            type: 'message',
            role: 'assistant',
            id: 'answer',
            status: 'completed',
            content: [{ type: 'output_text', text: 'Done.', annotations: [] }],
          }
  emit('response.created', { response })
  emit('response.output_item.added', { output_index: 0, item })
  emit('response.output_item.done', { output_index: 0, item })
  emit('response.completed', { response: { ...response, status: 'completed', output: [item] } })
  res.end()
})

const calls = []
const agent = new Codex(
  join(root, 'workspace'),
  (event) => {
    if (event.type === 'visual') {
      assert.deepEqual(event.visual, { title: 'Square', html: '<b>9</b>', height: 40 })
      calls.push('html_render')
    }
    if (['result', 'error', 'stopped'].includes(event.type)) complete(event)
  },
  (request) => {
    calls.push(request.tool.name)
    if (mode === 'reattach') assert.equal(request.tool.moveId, 'prior-note')
    if (mode === 'reattach' || mode === 'full') assert.equal(request.tool.reference, 1)
    if (mode === 'document') assert.equal(request.tool.action.first, 2)
    agent.answer(request.callId, { text: 'Synthetic response.' })
  },
  async () => ({ height: 40, warnings: [] }),
)

try {
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  )
  const port = server.address().port
  writeFileSync(
    join(home, 'config.toml'),
    [
      'model_provider = "folio_fixture"',
      '[model_providers.folio_fixture]',
      'name = "Folio fixture"',
      'base_url = "http://127.0.0.1:' + port + '/v1"',
      'wire_api = "responses"',
      'requires_openai_auth = false',
    ].join('\n'),
  )
  // This script runs once in its own Node process. Do not pass sign-in
  // variables, user configuration or credentials to the local CLI.
  for (const key of Object.keys(process.env))
    if (!/^(PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|LANG)$/i.test(key)) delete process.env[key]
  Object.assign(process.env, {
    HOME: root,
    USERPROFILE: root,
    CFFIXED_USER_HOME: root,
    TMPDIR: root,
    TEMP: root,
    TMP: root,
    CODEX_HOME: home,
    FOLIO_CODEX: cli,
  })
  const status = await agent.models()
  assert(status.connected && status.models.length, status.problem)
  const session = new WritingSession(
    { chats: () => [{ id: 'test' }] },
    'book',
    'test',
    join(root, 'draft'),
  )
  for (mode of [
    'attached',
    'visual',
    'document',
    'book',
    'full',
    'reattach',
    'interrupt',
    'revoked',
  ]) {
    count = 0
    calls.length = 0
    if (mode === 'full') agent.enableWriting(session)
    const result = new Promise((resolve) => {
      complete = resolve
    })
    const writes = ['full', 'reattach', 'interrupt'].includes(mode)
    const request = {
      id: mode,
      bookId: 'book',
      question: 'Test',
      current: { page: 1, pages: 3 },
      history: [],
      contents: '',
      clips:
        mode === 'document'
          ? [
              {
                kind: 'file',
                label: 'Course.pdf',
                page: 0,
                text: 'Overview',
                document: { kind: 'pdf', pages: 2 },
              },
            ]
          : writes
            ? [
                {
                  kind: 'text',
                  selectedText: true,
                  span: { start: 0, end: 7 },
                  label: 'Selection',
                  page: 1,
                  text: 'Heading',
                },
              ]
            : [],
      notes:
        mode === 'reattach'
          ? [{ id: 'prior-note', page: 1, note: 'Synthetic note', quote: '' }]
          : undefined,
      allowBookSearch: !['attached', 'visual', 'document'].includes(mode),
      preventSpoilers: true,
      options: { model: status.models[0].id, effort: 'low', speed: 'default' },
      fullAccess: writes ? session.grant : undefined,
    }
    await agent.ask(request, { title: 'Sample', author: 'Test' })
    if (mode === 'interrupt') {
      // Revoke while a real shell is running. A "stopped" event by itself
      // does not establish that the outstanding command was interrupted.
      for (let n = 0; n < 200 && !existsSync(started); n++) await pause(50)
      assert(existsSync(started), 'The delayed command did not start')
      await agent.disableWriting(session.grant.id)
      assert.equal((await result).type, 'stopped')
      await pause(3500)
      assert(!existsSync(output()), 'The command kept running after revocation')
      console.log(mode, 'passed')
      continue
    }
    const event = await result
    assert.equal(event.type, 'result', event.text)
    assert.equal(count, 3)
    assert.deepEqual(
      calls,
      mode === 'attached'
        ? []
        : mode === 'visual'
          ? ['html_render']
          : mode === 'document'
            ? ['attachment']
            : writes
              ? ['add_note']
              : ['read_pages'],
    )
    if (writes) assert.equal(readFileSync(output(), 'utf8'), 'sample')
    else assert(!existsSync(output()))
    console.log(mode, 'passed')
  }
} finally {
  agent.close()
  server.closeAllConnections()
  server.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
