import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../src/SupportQueries.tsx', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext },
})

for (const kind of ['customer', 'business']) {
  test(kind + ' View stays in its inbox and opens the selected ticket', () => {
    const id = 'a+b&c'
    const modules = {
      react: { ...React, useState: initial => [initial ?? { records: [{ id }] }] },
      './SupportQueries.css': {},
      './services/businessApplications': {},
      './services/liveRecords': { recordText: () => '', dateOf: () => undefined },
      './services/supportTickets': { ticketKind: () => kind, ticketStatus: () => '', senderField: () => '', sentAt: () => undefined },
    }
    const exports = {}
    new Function('require', 'exports', outputText)(key => modules[key] ?? require(key), exports)
    const path = '/' + kind + '-queries'
    const h = React.createElement
    const render = url => renderToStaticMarkup(h(MemoryRouter, { initialEntries: [url] },
      h(Routes, null, h(Route, { path, element: h(exports.SupportQueries, { kind }) }))))
    const href = html => html.match(/href="([^"]+)"/)[1].replaceAll('&amp;', '&')
    const inbox = path + '?q=a&status=unspecified'
    const view = href(render(inbox))
    assert.equal(view, inbox + '&ticket=' + encodeURIComponent(id))
    const details = render(view)
    assert.match(details, /Conversation history/)
    assert.match(details, /a\+b&amp;c/)
    assert.equal(href(details), inbox)
  })
}
