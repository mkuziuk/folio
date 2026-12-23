#!/usr/bin/env node
// Protocol fixture for automated tests only. Never invoke a network service.
import { createInterface } from 'node:readline'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { randomUUID } from 'node:crypto'

const editRequests = [
  'Revise the open document',
  'Break the PDF',
  'Update this book in place',
  'Apply the previous revision here',
  'Break this book in place',
]
let partialSent = false
const audit = (event) => appendFileSync(process.env.RILLO_TEST_AUDIT, JSON.stringify(event) + '\n')
// Stand in for a self-updating CLI without changing any system installation.
const updated = process.env.RILLO_TEST_AUDIT + '.updated'
if (process.argv[2] === '--version') {
  console.log(existsSync(updated) ? 'codex-cli 0.179.0' : 'codex-cli 0.178.0')
  process.exit(0)
}
if (process.argv[2] === '--help') {
  console.log('Commands:\n  update  Update Codex to the latest version')
  process.exit(0)
}
if (process.argv[2] === 'update') {
  audit({ type: 'update', args: process.argv.slice(2) })
  writeFileSync(updated, '0.179.0')
  process.exit(0)
}
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n')
const respond = (id, result) => send({ id, result })
const notify = (method, values) => send({ method, params: { threadId, ...values } })
const model = (model, displayName, isDefault, efforts, speeds) => ({
  model,
  displayName,
  isDefault,
  defaultReasoningEffort: efforts[0],
  supportedReasoningEfforts: efforts.map((reasoningEffort) => ({ reasoningEffort })),
  inputModalities: ['text', 'image'],
  serviceTiers: speeds,
})
const models = [
  model(
    'fixture-one',
    'Test One',
    true,
    ['medium', 'low', 'high'],
    [{ id: 'priority', name: 'Fast', description: 'Increased usage' }],
  ),
  model(
    'fixture-two',
    'Test Two',
    false,
    ['low', 'high', 'xhigh'],
    [{ id: 'ultrafast', name: 'Ultrafast', description: 'Fastest option' }],
  ),
]
let threadId, turnId, question, timeout
let referenceId, readingExcerpt
function finish(text) {
  const item = { id: 'article', type: 'agentMessage', phase: 'final_answer', text }
  notify('item/started', { item: { ...item, text: '' } })
  for (const delta of text.match(/[\s\S]{1,14}/g))
    notify('item/agentMessage/delta', { itemId: item.id, delta })
  notify('item/completed', { item })
  notify('turn/completed', { turn: { id: turnId, status: 'completed', items: [item] } })
}
function tool(name, args) {
  send({
    method: 'item/tool/call',
    id: 504,
    params: { threadId, turnId, callId: 'lookup', tool: name, namespace: null, arguments: args },
  })
}
createInterface({ input: process.stdin })
  .on('line', (line) => {
    const { id, method, params: p, result } = JSON.parse(line)
    if (method === 'initialize') respond(id, { userAgent: 'test' })
    if (method === 'model/list') {
      if (process.env.RILLO_TEST_HOLD_MODELS) {
        audit({ type: 'listing', shell: process.argv.includes('features.shell_tool=true') })
        return
      }
      respond(id, { data: models })
    }
    if (method === 'account/read')
      respond(id, {
        requiresOpenaiAuth: true,
        account: process.env.RILLO_TEST_SIGNED_OUT ? null : { type: 'chatgpt' },
      })
    if (method === 'thread/start') {
      threadId = randomUUID()
      audit({
        type: 'thread',
        shell: process.argv.includes('features.shell_tool=true'),
        turnsOffShell: process.argv.includes('features.shell_tool=false'),
        methods: p.dynamicTools.map((t) => t.name),
        drawingTools: p.dynamicTools
          .filter((t) =>
            ['plot', 'line', 'arrow', 'crop'].every((name) =>
              t.inputSchema?.properties?.canvas?.items?.properties?.type?.enum?.includes(name),
            ),
          )
          .map((t) => t.name),
        environment: p.environments,
        policy: p.approvalPolicy,
        sandbox: p.sandbox,
        ephemeral: p.ephemeral,
      })
      respond(id, { thread: { id: threadId } })
    }
    if (method === 'turn/start') {
      turnId = randomUUID()
      question = p.input.at(-1).text.split('\n').slice(1).join('\n')
      const { openPage, references, earlierConversation, contents, referenceFolder, savedNotes } =
        JSON.parse(p.input[0].text.split('\n')[1])
      const images = p.input.filter((item) => item.type === 'image').length
      audit({
        type: 'question',
        question,
        openPage,
        references,
        earlierConversation,
        savedNotes,
        referenceFolder,
        contents,
        images,
        model: p.model,
        effort: p.effort,
        speed: p.serviceTier,
      })
      respond(id, { turn: { id: turnId, status: 'inProgress' } })
      notify('turn/started', { turn: { id: turnId } })
      if (question === 'Repair a plot')
        return tool('html_render', {
          title: 'Broken plot',
          html: '<canvas></canvas><script>throw new Error("Missing series")</script>',
        })
      if (question === 'Make the square interactive' || question === 'Hold after the visual') {
        return tool('html_preview', {
          html: `<!doctype html><html><head><style>
            body { color: var(--foreground); }
            output { font-weight: bold; color: var(--accent) }
            button { float: right }
            @keyframes reveal { from { height: 0 } to { height: 120px } }
            p { height: 120px; animation: reveal .32s ease; overflow: hidden }
          </style></head><body>
            <label>Side <input type="range" min="1" max="9" value="3"></label>
            <output>9</output>
            <button type="button">Explain</button>
            <p hidden>Multiply the side by itself. <math><msup><mi>s</mi><mn>2</mn></msup></math></p>
            <script>
              const slider = document.querySelector('input')
              slider.oninput = () => document.querySelector('output').value = slider.value ** 2
              document.querySelector('button').onclick = () => {
                const note = document.querySelector('p')
                note.hidden = !note.hidden
              }
            </script>
          </body></html>`,
        })
      }
      if (question === 'Just the graph')
        return tool('html_render', {
          title: 'Graph only',
          html: '<svg viewBox="0 0 300 90"><circle cx="150" cy="45" r="32" fill="var(--chart-2)"/></svg>',
        })
      if (question === 'Show the HTML source')
        return finish(
          'An example.\n\n```html\n<button>Source</button>\n```\n\n<script>throw Error("literal")</script>',
        )
      if (['Compare CU', 'Read CU notes', 'Check CU'].includes(question)) {
        tool('find_references', { query: question === 'Read CU notes' ? 'заметки' : 'стох' })
        return
      }
      if (question === 'Stream in blocks') {
        const item = { id: 'blocks', type: 'agentMessage', phase: 'final_answer', text: '' }
        notify('item/started', { item })
        const chunks = [
          'First paragraph. [p. 1]\n\nSecond frag',
          'ment.\n\n\\[\nW_t - W_s\\sim\n\n',
          'N(0,t-s)\n\\]\n\n- One\n- Tw',
          'o\n\nDone.',
        ]
        function emit() {
          const delta = chunks.shift()
          item.text += delta
          notify('item/agentMessage/delta', { itemId: item.id, delta })
          if (chunks.length) timeout = setTimeout(emit, 1200)
          else {
            notify('item/completed', { item })
            notify('turn/completed', { turn: { id: turnId, status: 'completed', items: [item] } })
          }
        }
        emit()
        return
      }
      if (question === 'First attempt is interrupted') {
        if (partialSent) {
          finish('The complete answer [p. 1].')
        } else {
          partialSent = true
          const item = { id: 'partial', type: 'agentMessage', phase: 'final_answer', text: '' }
          notify('item/started', { item })
          notify('item/agentMessage/delta', { itemId: item.id, delta: 'Partial evidence [p. 1]' })
          timeout = setTimeout(() => finish('Delayed reply'), 20000)
        }
        return
      }
      if (question === 'Move it to my selection')
        return tool('update_note', { note: savedNotes?.[0]?.number, reference: 1 })
      if (question === 'Move to an unknown heading')
        return tool('update_note', { note: 1, page: openPage, quote: 'This heading is absent' })
      if (question === 'Move to a repeated heading')
        return tool('update_note', { note: 1, page: openPage, quote: 'Переход' })
      if (question === 'Attach to second heading')
        return tool('update_note', { note: 1, page: openPage, quote: 'Переход', occurrence: 2 })
      if (question === 'Recolor my note') return tool('update_note', { note: 1, color: 'purple' })
      if (question === 'Draw an axis and a vector')
        return tool('add_note', {
          page: openPage,
          canvas: [
            { type: 'line', points: [80, 300, 540, 300] },
            { type: 'arrow', points: [80, 300, 460, 110], color: 'blue' },
          ],
        })
      if (question === 'Reverse the vector')
        return tool('update_note', {
          note: savedNotes?.[0]?.number,
          canvas: [{ type: 'arrow', item: 2, points: [460, 110, 80, 300], color: 'blue' }],
        })
      if (question === 'Collapse the vector')
        return tool('update_note', {
          note: 1,
          canvas: [{ type: 'arrow', item: 2, points: [12, 12, 12, 12] }],
        })
      if (question === 'Sketch the wave')
        return tool('add_note', {
          page: openPage,
          canvas: [
            { type: 'text', text: 'Wave height', x: 60, y: 40 },
            { type: 'plot', expression: 'sin(x)', x: 60, y: 110, from: -6, to: 6 },
            { type: 'highlighter', points: [56, 55, 212, 55] },
            { type: 'pen', points: [540, 162, 502, 162, 510, 152], color: 'blue' },
          ],
        })
      if (question === 'Label the same drawing')
        return tool('update_note', {
          note: savedNotes?.[0]?.number,
          text: 'Period $2π$',
          canvas: [
            { type: 'text', item: 1, text: 'Amplitude', x: 60, y: 40 },
            { type: 'move', item: 4, x: 520, y: 130 },
            { type: 'text', text: 'Peak', x: 540, y: 80 },
          ],
        })
      if (question === 'Turn my rough line into a plot')
        return tool('update_note', {
          note: savedNotes?.[0]?.number,
          canvas: [
            { type: 'remove', item: 1 },
            { type: 'move', item: 2, x: 50, y: 30 },
            { type: 'plot', expression: 'x^2', x: 50, y: 100 },
          ],
        })
      if (question === 'Break the drawing')
        return tool('update_note', {
          note: 1,
          text: 'Bad edit',
          canvas: [{ type: 'plot', x: 5, y: 2, expression: 'bad()' }],
        })
      if (question === 'Use the supplied picture')
        return tool('update_note', {
          note: 1,
          canvas: [
            {
              type: 'image',
              reference: references.find((r) => r.image)?.reference,
              x: 610,
              y: 120,
              width: 200,
            },
          ],
        })
      if (question === 'Crop the supplied picture')
        return tool('update_note', {
          note: 1,
          canvas: [{ type: 'crop', item: 6, crop: { left: 0.2, top: 0, right: 1, bottom: 0.7 } }],
        })
      if (question === 'Note on selection')
        return tool('add_note', { text: 'On the selected words', color: 'mint' })
      if (question === 'Note on first heading')
        return tool('add_note', { page: 1, quote: 'Harbor Almanac', text: 'At the start' })
      if (question === 'Note on distant heading')
        return tool('add_note', { page: 5, quote: 'The return', text: 'At the end' })
      if (question === 'Read attached PDF')
        return tool('read_attachment', { reference: 1, first: 2 })
      if (question === 'View attached scan')
        return tool('view_attachment', { reference: 1, page: 3 })
      if (question === 'Search my document')
        return tool('search_attachment', { reference: 1, query: 'terminal example' })
      if (question === 'Save a page note' || question === 'Save a future note') {
        tool('add_note', {
          text: 'Независимые приращения $W_t$',
          page: question === 'Save a page note' ? openPage : 5,
        })
        return
      }
      if (editRequests.includes(question)) {
        tool('prepare_book_edit', {
          fromLastRevision: question === 'Apply the previous revision here',
        })
        return
      }
      if (question === 'Hold reply') {
        timeout = setTimeout(() => finish('Delayed reply'), 20000)
        return
      }
      if (question === 'Fail reply') {
        notify('error', { willRetry: false, error: { message: 'Offline test' } })
        return
      }
      if (question === 'Check after reflow') {
        timeout = setTimeout(() => tool('read_pages', { first: openPage }), 1200)
        return
      }
      if (question === 'Find seals') {
        tool('search_book', { query: 'seals' })
        return
      }
      if (question === 'Page three') {
        tool('view_page', { page: 3 })
        return
      }
      if (question === 'Read ahead') {
        tool('read_pages', { first: 5 })
        return
      }
      if (question === 'Inspect second') {
        tool('read_pages', { first: 2 })
        return
      }
      if (question === 'Compare pages') {
        finish(
          'The evidence [pp. 2–3] also appears later [pages 4, 5]. A literal `[p. 1]` and an invalid page [p. 20].',
        )
        return
      }
      if (question === 'Refine the partitions') {
        finish(String.raw`**Step 2. Show that refinement preserves volume**

Consider any original box
\[
B=I_1\times\cdots\times I_d.
\]
For each \(j\), let
\[
\mathcal S_j=\{J\in\mathcal J_j:J\subseteq I_j\}.
\]
By elementary additivity of lengths,
\[
|I_j|=\sum_{J\in\mathcal S_j}|J|.
\]
Consequently, by the distributive law,
\[
\begin{aligned}
|B| &=\prod_{j=1}^{d}|I_j|\\
&=\prod_{j=1}^{d}\left(\sum_{J\in\mathcal S_j}|J|\right)\\
&=\sum_{\substack{J_1\in\mathcal S_1\\\vdots\\J_d\in\mathcal S_d}}|J_1|\cdots|J_d|\\
&=\sum_{\substack{R\in\mathcal R\\R\subseteq B}}|R|.
\end{aligned}
\]

**Step 3. Conclude**

Since the refined boxes partition each original box,
\[\boxed{\sum_{i=1}^{k}|B_i|=\sum_{R\in\mathcal R}|R|=\sum_{i=1}^{k'}|B'_i|}.\]
Hence the measure is independent of the partition. \(\square\) [p. 2]

A wider identity for comparison:

$$\underbrace{a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9 + a_{10} + a_{11} + a_{12}}_{12\text{ terms}} = \sum_{i=1}^{12} a_i$$`)
        return
      }
      if (question === 'Math sample') {
        finish(
          'Here is **math** $x^2 + y^2 = z^2$ [p. 1].\n\n![image](https://invalid.invalid/file.png)',
        )
        return
      }
      const page = references[0]?.page ?? openPage
      finish(
        (images ? 'The picture is attached. ' : 'The answer is **here**. ') + '[p. ' + page + ']',
      )
    }
    if (!method && id === 504) {
      const text = result.contentItems[0].text
      const hasImage = result.contentItems.some((item) => item.type === 'inputImage')
      audit({ type: 'result', text, hasImage, success: result.success })
      if (question === 'Repair a plot') {
        if (!result.success && text.includes('Missing series'))
          return tool('html_render', {
            title: 'Oversized plot',
            html: '<style>body{min-height:100vh}</style><p>Series A</p>',
          })
        if (!result.success && text.includes('page height'))
          return tool('html_render', { title: 'Adjusted plot', html: '<p>Series A</p>' })
        return finish('Adjusted the plot.')
      }
      if (
        result.success &&
        (question === 'Make the square interactive' || question === 'Hold after the visual')
      ) {
        if (text.startsWith('{'))
          return tool('html_render', {
            title: 'Area of a square',
            previewId: JSON.parse(text).previewId,
          })
        if (question === 'Hold after the visual') return
        timeout = setTimeout(() => finish('The area is $s^2$ [p. 2].'), 1800)
        return
      }
      if (result.success && question === 'Just the graph') {
        notify('turn/completed', { turn: { id: turnId, status: 'completed', items: [] } })
        return
      }
      if (result.success && /^(Updated the same note|Saved a note)/.test(text)) {
        finish('Your note is ready.')
        return
      }
      if (result.success && editRequests.includes(question)) {
        if (text.startsWith('{')) {
          const { workingCopy } = JSON.parse(text)
          const base = join(process.env.RILLO_USER_DATA, 'Imports')
          if (
            dirname(dirname(workingCopy)) !== base ||
            relative(base, workingCopy).startsWith('..')
          )
            throw new Error('Expected a disposable working copy')
          if (question === 'Update this book in place')
            appendFileSync(workingCopy, '\n\nНезависимые приращения.')
          else if (question !== 'Apply the previous revision here')
            writeFileSync(
              workingCopy,
              question.startsWith('Break') ? 'broken' : 'A newly revised paragraph.',
            )
          tool(
            question === 'Revise the open document' || question === 'Break the PDF'
              ? 'save_book_revision'
              : 'save_book_in_place',
            {},
          )
        } else
          finish(
            text.includes('in place') ? 'Updated in place.' : 'The edited copy is on the shelf.',
          )
        return
      }
      if (result.success && ['Compare CU', 'Read CU notes'].includes(question)) {
        const { files, excerpts } = JSON.parse(text)
        if (files?.length) {
          referenceId = files[0].id
          readingExcerpt = false
          tool('search_reference', {
            fileId: referenceId,
            query: question === 'Read CU notes' ? 'ПРИРАЩЕНИЯ' : 'increments',
          })
        } else if (!excerpts?.length) finish('Reference not found.')
        else if (question === 'Read CU notes') finish('Заметки.md, раздел 1.')
        else if (hasImage) finish('Compare [p. 1] with Лекция.pdf, page 2.')
        else if (!readingExcerpt) {
          readingExcerpt = true
          tool('read_reference', { fileId: referenceId, first: excerpts[0].number })
        } else tool('view_reference', { fileId: referenceId, page: excerpts[0].number })
        return
      }
      finish(
        !result.success
          ? 'Access limited.'
          : hasImage
            ? 'A scanned diagram [p. 3].'
            : text.includes('seals')
              ? 'Seventeen seals [p. 2].'
              : 'No matching passage.',
      )
    }
    if (method === 'turn/interrupt') {
      clearTimeout(timeout)
      audit({ type: 'stop' })
      respond(id, {})
      notify('turn/completed', { turn: { id: turnId, status: 'interrupted', items: [] } })
    }
    if (method === 'thread/unsubscribe') respond(id, { status: 'unsubscribed' })
  })
  .on('close', () => process.exit(0))
