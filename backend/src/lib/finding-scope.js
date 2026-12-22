'use strict';

const { parseDocument, DomUtils } = require('htmlparser2');
const { escape } = require('lodash');

const blockTags = new Set(['p', 'div', 'li', 'ul', 'ol', 'blockquote', 'pre', 'table', 'tr', 'td', 'th']);
const inlineTags = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'code', 'mark', 'span', 'sub', 'sup']);

function scopeChunks(node) {
    if (node.type === 'text') {
        return node.data.split(/\r\n?|\n/).flatMap((line, index) => index ? [null, escape(line)] : [escape(line)]);
    }
    if (node.type !== 'tag') return [];
    if (node.name === 'br') return [null];

    const children = node.children.flatMap(scopeChunks);
    if (/^h[1-6]$/.test(node.name)) {
        return [null, ...joinScopeChunks(children, line => `<${node.name}>${line}</${node.name}>`, true), null];
    }
    if (blockTags.has(node.name)) return [null, ...children, null];
    if (!inlineTags.has(node.name)) return children;

    const attrs = Object.fromEntries(Object.entries(node.attribs).filter(([name]) =>
        ['href', 'title', 'target', 'rel', 'style', 'data-color', 'class'].includes(name)
    ));
    if (attrs.href && !/^(?:https?:|ftp:|mailto:|\/|#)/i.test(attrs.href)) delete attrs.href;
    const tag = DomUtils.getOuterHTML({...node, attribs: attrs, children: []});
    const closing = `</${node.name}>`;
    const opening = tag.slice(0, -closing.length);
    return joinScopeChunks(children, line => opening + line + closing, true);
}

function joinScopeChunks(chunks, format, keepBreaks = false) {
    const lines = [];
    let line = '';
    for (const chunk of [...chunks, null]) {
        if (chunk !== null) {
            line += chunk;
            continue;
        }
        if (line.trim()) lines.push(format(line));
        if (keepBreaks) lines.push(null);
        line = '';
    }
    if (keepBreaks) lines.pop();
    return lines;
}

function normalizeFindingScope(value) {
    if (Array.isArray(value)) value = value.join('\n');
    if (typeof value !== 'string' || !value.trim()) return '';
    const chunks = parseDocument(value).children.flatMap(scopeChunks);
    const rows = joinScopeChunks(chunks, line => {
        // Strip a manually typed list marker. Addresses such as 192.0.2.1 stay intact.
        const content = line.replace(/^((?:\s*<[^>]+>)*\s*)(?:[-*•▪◦]|\d+[.)])\s+/u, '$1').trim();
        if (!DomUtils.textContent(parseDocument(content)).trim()) return '';
        return /^<h[1-6]>/.test(content) ? `<li>${content}</li>` : `<li><p>${content}</p></li>`;
    }).filter(Boolean);
    return rows.length ? `<ul>${rows.join('')}</ul>` : '';
}

module.exports = normalizeFindingScope;
module.exports.findingScopeLines = value => {
    const list = parseDocument(normalizeFindingScope(value)).children[0];
    return (list?.children || []).map(item => DomUtils.textContent(item).trim()).join('\n');
};
