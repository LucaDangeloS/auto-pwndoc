import { Extension } from '@tiptap/core'
import { DOMSerializer } from '@tiptap/pm/model'
import AiService from '@/services/ai'
import { sanitizeHtml, isAbortError, notifyError, extractErrorMessage } from '@/services/ai-helpers'
import { $t } from '@/boot/i18n'

export const AiAssistantExtension = Extension.create({
    name: 'aiAssistant',

    addStorage() {
        return {
            loading: false,
            controller: null,
            currentAction: null
        }
    },

    addCommands() {
        return {
            aiGenerate: (fieldName, aiContext, options) => ({ editor }) => {
                runAiCommand(editor, 'generate', editor.getHTML(), fieldName, aiContext, null, options)
                return true
            },

            aiComplete: (fieldName, aiContext, options) => ({ editor }) => {
                const text = editor.getHTML()
                runAiCommand(editor, 'complete', text, fieldName, aiContext, null, options)
                return true
            },

            aiRewrite: (fieldName, aiContext, options) => ({ editor }) => {
                const requestedRange = options && options.selectionRange
                const currentSelection = editor.state.selection
                let { from, to } = requestedRange && requestedRange.from < requestedRange.to
                    ? requestedRange
                    : currentSelection
                if (from < to) {
                    // A code block is a single piece of evidence, even if only part of it was selected.
                    editor.state.doc.nodesBetween(from, to, (node, pos) => {
                        if (node.type.name !== 'codeBlock') return
                        from = Math.min(from, pos)
                        to = Math.max(to, pos + node.nodeSize)
                        return false
                    })
                }
                const selectedHtml = from < to ? selectionRangeToHtml(editor, { from, to }) : ''
                const hasSelectedContent = selectedHtml
                    .replace(/<(?:img|pre)\b[^>]*>/gi, '[evidence]')
                    .replace(/<[^>]+>/g, '')
                    .trim()
                if (!hasSelectedContent) {
                    runAiCommand(editor, 'rewrite', editor.getHTML(), fieldName, aiContext, null, options)
                } else {
                    runAiCommand(editor, 'rewrite', selectedHtml, fieldName, aiContext, { from, to }, options)
                }
                return true
            },

            aiCancel: () => ({ editor }) => {
                cancelAiCommand(editor)
                return true
            }
        }
    }
})

function getStorage(editor) {
    if (!editor) return null
    const ext = editor.extensionManager.extensions.find(e => e.name === 'aiAssistant')
    return ext ? ext.storage : null
}

async function runAiCommand(editor, action, text, fieldName, aiContext, selectionRange, options) {
    const storage = getStorage(editor)
    if (storage && storage.loading) {
        // already running — ignore
        return
    }

    const controller = new AbortController()
    if (storage) {
        storage.loading = true
        storage.controller = controller
        storage.currentAction = action
    }

    editor.setEditable(false)

    try {
        const { draftHtml, blocks } = markEvidenceBlocks(text)
        const payload = buildAiPayload(action, draftHtml, fieldName, aiContext)
        if (fieldName === 'poc' && selectionRange) {
            // Vision should number the same images as the selected draft.
            payload.context.findingPoc = text
        }

        // Optional "review anonymized input before sending" safeguard: preview
        // the anonymized context, let the user accept/edit/reject it, then send
        // the approved values so generation uses exactly what was reviewed.
        const review = options && options.review
        if (review && review.needed && typeof review.requestApproval === 'function') {
            const previewResp = await AiService.anonymizePreview(
                { fieldName: fieldName || '', context: payload.context, text: payload.text },
                controller.signal
            )
            const anon = previewResp && previewResp.data ? previewResp.data.datas : null
            if (anon && anon.anonymized) {
                const approved = await review.requestApproval(anon)
                if (!approved) {
                    // User rejected — cancel the request without generating.
                    editor.setEditable(true)
                    return
                }
                payload.context.anonymizationReviewed = true
                payload.context.approvedAnonymization = approved
            }
        }

        const html = await requestAiHtml(payload, controller.signal)
        if (!html) throw new Error($t('aiEmptyResponse'))

        const sanitized = sanitizeHtml(restoreEvidenceBlocks(html, blocks))

        editor.setEditable(true)

        if (options && typeof options.onResult === 'function') {
            options.onResult(buildAiResult(editor, action, sanitized, selectionRange))
        } else {
            applyAiResult(editor, action, sanitized, selectionRange)
        }
    } catch (err) {
        editor.setEditable(true)
        if (isAbortError(err)) {
            // cancelled by user or unmount — silent
            return
        }
        console.error('[AI Assistant]', err)
        const retry = () => runAiCommand(editor, action, text, fieldName, aiContext, selectionRange, options)
        notifyError(err, 'aiError', [
            { label: $t('btn.retry'), color: 'white', noCaps: true, handler: retry }
        ])
    } finally {
        if (storage) {
            storage.loading = false
            storage.controller = null
            storage.currentAction = null
        }
        if (options && typeof options.onDone === 'function') options.onDone()
    }
}

export function cancelAiCommand(editor) {
    const storage = getStorage(editor)
    if (!storage || !storage.controller) return
    try { storage.controller.abort() } catch (_) { /* noop */ }
    storage.controller = null
    storage.loading = false
    storage.currentAction = null
    try { editor.setEditable(true) } catch (_) { /* noop */ }
}

function buildAiPayload(action, text, fieldName, aiContext) {
    return {
        action,
        text,
        fieldName: fieldName || '',
        context: {
            findingTitle: aiContext && aiContext.findingTitle ? aiContext.findingTitle : '',
            locale: aiContext && aiContext.locale ? aiContext.locale : '',
            auditName: aiContext && aiContext.auditName ? aiContext.auditName : '',
            severity: aiContext && aiContext.severity ? aiContext.severity : '',
            severityCount: aiContext && aiContext.severityCount ? aiContext.severityCount : '',
            severityPrefix: aiContext && aiContext.severityPrefix ? aiContext.severityPrefix : '',
            overallRisk: aiContext && aiContext.overallRisk ? aiContext.overallRisk : '',
            findingsDigest: aiContext && aiContext.findingsDigest ? aiContext.findingsDigest : '',
            findingDescription: aiContext && aiContext.findingDescription ? aiContext.findingDescription : '',
            findingReferences: aiContext?.findingReferences || [],
            findingPoc: aiContext && aiContext.findingPoc ? aiContext.findingPoc : '',
            auditContext: aiContext && aiContext.auditContext ? aiContext.auditContext : ''
        }
    }
}

async function requestAiHtml(payload, signal) {
    const response = await AiService.generate(payload, signal)
    return response.data && response.data.datas ? response.data.datas.html : ''
}

function buildAiResult(editor, action, html, selectionRange) {
    const previousHtml = selectionRange ? selectionRangeToHtml(editor, selectionRange) : editor.getHTML()
    const proposedHtml = html
    return { action, previousHtml, proposedHtml, selectionRange }
}

function selectionRangeToHtml(editor, { from, to }) {
    const fragment = editor.state.doc.slice(from, to).content
    const container = document.createElement('div')
    container.appendChild(DOMSerializer.fromSchema(editor.schema).serializeFragment(fragment))
    return container.innerHTML
}

function markEvidenceBlocks(html) {
    const template = document.createElement('template')
    template.innerHTML = html
    const blocks = new Map()
    let imageIndex = 0
    let codeIndex = 0
    template.content.querySelectorAll('pre, img').forEach(block => {
        if (!template.content.contains(block)) return
        const marker = block.tagName === 'IMG'
            ? `[IMAGE ${++imageIndex} OMITTED]`
            : `[CODE BLOCK ${++codeIndex} OMITTED]`
        blocks.set(marker, block)
        block.replaceWith(document.createTextNode(' ' + marker + ' '))
    })
    return { draftHtml: template.innerHTML, blocks }
}

export function restoreEvidenceBlocks(html, blocks) {
    if (!blocks.size) return html
    const template = document.createElement('template')
    template.innerHTML = html
    template.content.querySelectorAll('img, pre').forEach(block => block.remove())
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
    const textNodes = []
    while (walker.nextNode()) textNodes.push(walker.currentNode)
    const restored = new Set()
    const placeholderPattern = /(\[(?:IMAGE|CODE BLOCK) \d+ OMITTED\])/gi
    for (const node of textNodes) {
        const parts = node.data.split(placeholderPattern)
        if (parts.length === 1) continue
        const fragment = document.createDocumentFragment()
        parts.forEach((part, index) => {
            if (index % 2 === 0) {
                fragment.append(part)
                return
            }
            const marker = part.toUpperCase()
            const block = blocks.get(marker)
            if (!block || restored.has(marker)) return
            restored.add(marker)
            fragment.append(block.cloneNode(true))
        })
        node.replaceWith(fragment)
    }
    if (restored.size !== blocks.size) throw new Error($t('aiEvidenceBlocksMissing'))
    // HTML paragraphs cannot contain pre elements. Reparsing places them between paragraphs.
    template.innerHTML = template.innerHTML
    template.content.querySelectorAll('p').forEach(paragraph => {
        if (!paragraph.textContent.trim() && !paragraph.querySelector('img, br')) paragraph.remove()
    })
    return template.innerHTML
}

export function applyAiResult(editor, action, html, selectionRange) {
    const safe = sanitizeHtml(html)
    if (action === 'generate') {
        editor.commands.setContent(safe)
    } else if (action === 'complete') {
        editor.commands.setContent(safe)
    } else if (action === 'rewrite') {
        if (selectionRange) {
            editor.chain().focus()
                .deleteRange(selectionRange)
                .insertContentAt(selectionRange.from, safe)
                .run()
        } else {
            editor.commands.setContent(safe)
        }
    }
}
