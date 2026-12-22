import { HocuspocusProvider } from '@hocuspocus/provider'
import { Dexie } from 'dexie'
import { isEqual } from 'lodash'
import * as Y from 'yjs'

const textFields = ['title', 'references']
export const scalarFields = [
  ...textFields, 'taxonomies', 'cvssv3', 'cvssv4', 'priority',
  'remediationComplexity', 'status', 'retestStatus'
]

let storage
function drafts() {
  if (!storage) {
    storage = new Dexie('autopwndocFindingCollaboration')
    storage.version(1).stores({updates: '&id, room'})
  }
  return storage.updates
}

function replaceText(text, value) {
  const previous = text.toString()
  let start = 0
  while (start < previous.length && start < value.length && previous[start] === value[start]) start++
  let end = 0
  while (end < previous.length - start && end < value.length - start &&
         previous[previous.length - end - 1] === value[value.length - end - 1]) end++
  const removed = previous.length - start - end
  if (removed) text.delete(start, removed)
  const inserted = value.slice(start, value.length - end)
  if (inserted) text.insert(start, inserted)
}

export async function connectFindingDraft(auditId, findingId, userId, handlers) {
  const name = `${auditId}/findings/${findingId}`
  const room = `${userId}:${name}`
  const document = new Y.Doc()
  const properties = document.getMap('fields')
  const localId = `${room}:${document.clientID}`
  const recovered = await drafts().where('room').equals(room).toArray().catch(() => [])
  for (const {update} of recovered) Y.applyUpdate(document, update)

  let pendingUpdate
  let storageQueue = Promise.resolve()
  let ready = false
  let currentStatus = 'connecting'
  function writeLocal(job) {
    storageQueue = storageQueue.then(job).catch(error => console.warn('Finding draft storage:', error.message))
  }
  document.on('update', (update, origin, _, transaction) => {
    if (!transaction.local) return
    pendingUpdate = pendingUpdate ? Y.mergeUpdates([pendingUpdate, update]) : update
    const snapshot = pendingUpdate
    writeLocal(() => drafts().put({id: localId, room, update: snapshot}))
  })

  function scalarValues() {
    return {
      ...properties.toJSON(),
      title: document.getText('title').toString(),
      references: document.getText('references').toString().split('\n')
    }
  }
  document.on('afterTransaction', transaction => {
    if (!ready || transaction.local || !transaction.changed.size) return
    if (transaction.changed.has(properties) || textFields.some(field => transaction.changed.has(document.getText(field)))) {
      handlers.onFields(scalarValues())
    }
  })

  const url = new URL('/collab/', window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  let provider
  provider = new HocuspocusProvider({
    name,
    url: url.href,
    document,
    onStatus({status}) {
      currentStatus = status
      handlers.onStatus(status, ready && status === 'connected' && !provider?.hasUnsyncedChanges)
    },
    onSynced() {
      ready = true
      handlers.onFields(scalarValues())
      handlers.onReady()
      handlers.onStatus(currentStatus, currentStatus === 'connected' && !provider.hasUnsyncedChanges)
    },
    onUnsyncedChanges({number}) {
      if (ready && !number) {
        pendingUpdate = undefined
        writeLocal(() => drafts().bulkDelete([localId, ...recovered.map(({id}) => id)]))
      }
      handlers.onStatus(currentStatus, ready && currentStatus === 'connected' && !number)
    },
    onAuthenticationFailed() {
      handlers.onStatus('disconnected', false)
    }
  })

  return {
    document,
    provider,
    syncFields(finding) {
      document.transact(() => {
        for (const field of textFields) {
          const value = field === 'references' ? (finding.references || []).join('\n') : finding.title || ''
          replaceText(document.getText(field), value)
        }
        for (const field of scalarFields) {
          if (!textFields.includes(field) && !isEqual(finding[field], properties.get(field))) {
            properties.set(field, JSON.parse(JSON.stringify(finding[field] ?? null)))
          }
        }
      })
    },
    destroy() {
      provider.destroy()
      document.destroy()
    }
  }
}
