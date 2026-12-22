'use strict';

const Y = require('yjs');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { Server } = require('@hocuspocus/server');
const { isEqual } = require('lodash');
const { acl, jwtSecret } = require('./auth');
const { writeEditorHtml, readEditorHtml } = require('./finding-editor-html');
const normalizeFindingScope = require('./finding-scope');

const richFields = ['description', 'observation', 'poc', 'retestEvidence', 'scope', 'remediation'];
const textFields = ['title', 'references'];
const scalarDefaults = {
    taxonomies: [], cvssv3: '', cvssv4: '', priority: null,
    remediationComplexity: null, status: 1, retestStatus: 'unknown'
};
const findingRoom = /^([a-f0-9]{24})\/findings\/([a-f0-9]{24})$/;
const pending = new Map();
let hub;

const nameFor = (auditId, findingId) => `${auditId}/findings/${findingId}`.toLowerCase();
const drafts = () => mongoose.connection.collection('findingdrafts');
const settings = () => mongoose.model('Settings').getAll();
const audits = () => mongoose.model('Audit');

function actorFromCookie(headers) {
    const cookie = (typeof headers?.get === 'function' ? headers.get('cookie') : headers?.cookie) || '';
    const encoded = cookie.match(/(?:^|;\s*)token=([^;]+)/)?.[1];
    if (!encoded) return null;
    try {
        const token = decodeURIComponent(encoded).match(/^JWT (\S+)$/)?.[1];
        return jwt.verify(token, jwtSecret);
    } catch {
        return null;
    }
}

async function authorizeDocument(actor, documentName) {
    const match = findingRoom.exec(documentName);
    const auditId = match?.[1] || documentName;
    if (!/^[a-f0-9]{24}$/i.test(auditId) || !acl.isTokenAllowed(actor, 'audits:read')) {
        throw new Error('Collaboration access denied');
    }
    const query = {_id: auditId};
    if (match) query['findings._id'] = match[2];
    const [audit, user, appSettings] = await Promise.all([
        audits().findOne(query).select('state creator collaborators reviewers').lean(),
        mongoose.model('User').exists({_id: actor.id, enabled: {$ne: false}}),
        settings()
    ]);
    const hasUser = list => list.some(id => String(id) === String(actor.id));
    const writer = audit && hasUser([audit.creator, ...audit.collaborators]);
    if (!audit || !user || !(writer || hasUser(audit.reviewers) || acl.isTokenAllowed(actor, 'audits:read-all'))) {
        throw new Error('Collaboration access denied');
    }
    return acl.isTokenAllowed(actor, 'audits:update') &&
        (writer || acl.isTokenAllowed(actor, 'audits:update-all')) &&
        (!appSettings.reviews.enabled || audit.state === 'EDIT');
}

function updateDraft(document, fields, appendField) {
    document.transact(() => {
        for (const field of richFields) {
            if (!Object.hasOwn(fields, field)) continue;
            writeEditorHtml(document.getXmlFragment(field), field === 'scope' ? normalizeFindingScope(fields[field]) : fields[field], field === appendField);
        }
        for (const field of textFields) {
            if (!Object.hasOwn(fields, field)) continue;
            const content = field === 'references' ? (fields[field] || []).join('\n') : fields[field] || '';
            const draft = document.getText(field);
            if (draft.toString() === content) continue;
            draft.delete(0, draft.length);
            if (content) draft.insert(0, content);
        }
        const properties = document.getMap('fields');
        for (const field of Object.keys(scalarDefaults)) {
            if (Object.hasOwn(fields, field)) properties.set(field, fields[field] ?? scalarDefaults[field]);
        }
    });
}

function readDraft(document) {
    const properties = document.getMap('fields');
    return {
        ...Object.fromEntries(richFields.map(field => [field, readEditorHtml(document.getXmlFragment(field))])),
        ...Object.fromEntries(Object.entries(scalarDefaults).map(([field, fallback]) => [field, properties.get(field) ?? fallback])),
        title: document.getText('title').toString(),
        references: document.getText('references').toString().split('\n').map(line => line.trim()).filter(Boolean)
    };
}

function draftChanges(document, finding) {
    const baseline = new Y.Doc();
    try {
        updateDraft(baseline, finding);
        const saved = readDraft(baseline);
        return Object.fromEntries(Object.entries(readDraft(document)).filter(([field, value]) => !isEqual(value, saved[field])));
    } finally {
        baseline.destroy();
    }
}

function startFindingCollaboration(port) {
    const server = new Server({
        port: Number(port),
        debounce: 450,
        maxDebounce: 1800,
        async onAuthenticate({documentName, requestHeaders, request, connectionConfig}) {
            const actor = actorFromCookie(requestHeaders || request?.headers);
            connectionConfig.readOnly = !(await authorizeDocument(actor, documentName));
            return {actor};
        },
        async onLoadDocument({documentName, document}) {
            const match = findingRoom.exec(documentName);
            if (!match) return;
            const saved = await drafts().findOne({_id: documentName});
            if (saved?.state) {
                Y.applyUpdate(document, saved.state.value());
                return;
            }
            const finding = await audits().getFinding(true, match[1], null, match[2]);
            updateDraft(document, finding.toObject());
        },
        async onStoreDocument({documentName, document}) {
            const match = findingRoom.exec(documentName);
            if (!match || !await audits().exists({_id: match[1], 'findings._id': match[2]})) return;
            await drafts().updateOne({_id: documentName}, {$set: {state: Buffer.from(Y.encodeStateAsUpdate(document))}}, {upsert: true});
        }
    });
    hub = server.hocuspocus;
    server.listen();
}

// Serialize API writes and publishing per finding. Live edits continue to merge
// in the document while a snapshot is being published.
async function withFindingDraft(auditId, findingId, callback) {
    const name = nameFor(auditId, findingId);
    const previous = pending.get(name) || Promise.resolve();
    const operation = previous.catch(() => {}).then(async () => {
        const connection = await hub.openDirectConnection(name);
        try {
            return await callback(connection);
        } finally {
            await connection.disconnect();
        }
    });
    pending.set(name, operation);
    try {
        return await operation;
    } finally {
        if (pending.get(name) === operation) pending.delete(name);
    }
}

async function closeFindingDraft(auditId, findingId) {
    const name = nameFor(auditId, findingId);
    hub.closeConnections(name);
    await drafts().deleteOne({_id: name});
}

async function closeAuditDrafts(auditId) {
    const prefix = `${auditId}/findings/`.toLowerCase();
    for (const name of hub.documents.keys()) {
        if (name.startsWith(prefix)) hub.closeConnections(name);
    }
    await drafts().deleteMany({_id: {$gte: prefix, $lt: prefix + '\uffff'}});
}

module.exports = {
    startFindingCollaboration, withFindingDraft, closeFindingDraft, closeAuditDrafts,
    updateDraft, readDraft, draftChanges, richFields
};
