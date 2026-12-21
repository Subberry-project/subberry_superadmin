import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

function load(name, modules = {}) {
  const source = readFileSync(new URL('../src/services/' + name + '.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
  })
  const exports = {}
  new Function('require', 'exports', outputText)(key => modules[key], exports)
  return exports
}

const tickets = load('supportTickets', { './liveRecords': load('liveRecords') })

test('support uses the scoped inbox and reuses the message ID for retries only', () => {
  let next = 0
  const service = load('supportTickets', {
    './firebase': {},
    './liveRecords': { watchRecords: (path, constraints) => [path, ...constraints] },
    'firebase/firestore': {
      where: (...args) => args, orderBy: (...args) => args, limit: n => n,
      collection: () => ({}), doc: () => ({ id: String(++next).padStart(20, '0') }),
    },
    'firebase/functions': { httpsCallable: (_, name) => payload => [name, payload] },
  })
  assert.deepEqual(service.watchTickets(), ['supportTickets', ['recipient', '==', 'support'], ['updatedAt', 'desc'], 30])
  assert.deepEqual(service.watchMessages('t'), ['supportTickets/t/messages'])
  const initial = service.prepareReply('t', ' Hello ')
  assert.equal(initial.messageId.length, 20)
  assert.deepEqual(service.sendReply(initial), ['updateSupportTicket', {
    ticketId: 't', action: 'reply', messageId: initial.messageId, body: 'Hello',
  }])
  assert.equal(service.prepareReply('t', 'Hello', initial), initial)
  assert.notEqual(service.prepareReply('t', 'Changed', initial).messageId, initial.messageId)
  assert.notEqual(service.prepareReply('other', 'Hello', initial).messageId, initial.messageId)
  assert.throws(() => service.prepareReply('t', '  '))
})

test('support sender roles distinguish customers from business owners without guessing ambiguous IDs', () => {
  assert.equal(tickets.ticketKind({ openerType: 'Customer' }), 'customer')
  assert.equal(tickets.ticketKind({ openerType: 'Business' }), 'business')
  assert.equal(tickets.ticketKind({ sender: { role: 'Business Owner' } }), 'business')
  assert.equal(tickets.ticketKind({ senderType: 'customer', businessId: 'b' }), 'customer')
  assert.equal(tickets.ticketKind({ customerId: 'c', businessId: 'b' }), undefined)
  assert.equal(tickets.isUnresolved({ status: 'Resolved' }), false)
  assert.equal(tickets.isUnresolved({ status: 'open' }), true)
})

test('messages use timestamp order even when document IDs sort differently', () => {
  const original = { id: 'z', createdAt: { toDate: () => new Date(100) } }
  const reply = { id: 'a', sentAt: new Date(200) }
  assert.deepEqual([reply, original].sort(tickets.chronological), [original, reply])
})

test('status updates reject stale tickets and only write status and update time', async () => {
  const ticket = { id: 't', recipient: 'support', openerType: 'customer', status: 'open' }
  const writes = []
  const service = load('supportTickets', {
    './firebase': {},
    './liveRecords': load('liveRecords'),
    'firebase/firestore': {
      doc: (_, path, id) => [path, id],
      serverTimestamp: () => 'server time',
      runTransaction: (_, apply) => apply({
        get: async () => ({ data: () => ticket }),
        update: (...args) => writes.push(args),
      }),
    },
  })
  await assert.rejects(service.changeStatus({ ...ticket, status: 'closed' }, 'resolved'), /changed/)
  await service.changeStatus(ticket, 'resolved')
  assert.deepEqual(writes, [[['supportTickets', 't'], { status: 'resolved', updatedAt: 'server time' }]])
})

test('customer resolution is reflected in the inbox and dashboard until reopened', () => {
  const open = { id: 't', openerType: 'customer', status: 'open' }
  const resolved = { ...open, resolvedAt: new Date(200) }
  assert.equal(tickets.ticketStatus(open), 'open')
  assert.equal(tickets.ticketStatus({ ...open, isResolved: true }), 'resolved')
  assert.equal(tickets.ticketStatus(resolved), 'resolved')
  assert.equal(tickets.isUnresolved(resolved), false)
  assert.equal(tickets.ticketStatus({ ...resolved, reopenedAt: new Date(300) }), 'open')
  assert.equal(tickets.ticketStatus({ ...resolved, reopenedAt: new Date(100) }), 'resolved')
  assert.equal(tickets.ticketStatus({ ...resolved, status: 'closed' }), 'closed')
  assert.equal(tickets.ticketStatus({ ...resolved, isResolved: false }), 'open')
})
