'use strict';

const Y = require('yjs');
const { parseDocument, DomUtils } = require('htmlparser2');
const { escape } = require('lodash');

// Node names match the TipTap schema used by the finding editor.
const blocks = {
    p: 'paragraph', blockquote: 'blockquote', ul: 'bulletList', ol: 'orderedList', li: 'listItem',
    table: 'table', tr: 'tableRow', td: 'tableCell', th: 'tableHeader',
    br: 'hardBreak', hr: 'horizontalRule', img: 'custom_image', figure: 'figure'
};
const tags = Object.fromEntries(Object.entries(blocks).map(([tag, node]) => [node, tag]));
const marks = {
    strong: 'bold', b: 'bold', em: 'italic', i: 'italic', s: 'strike', strike: 'strike',
    del: 'strike', u: 'underline', code: 'code', mark: 'highlight', a: 'link'
};
const markTags = {bold: 'strong', italic: 'em', strike: 's', underline: 'u', code: 'code', highlight: 'mark', link: 'a'};

function safeUrl(value, image = false) {
    if (typeof value !== 'string' || /[\u0000-\u0020]/u.test(value.trim())) return undefined;
    const url = value.trim();
    if (image && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(url)) return url;
    if (!/^[\w+-]+:/i.test(url) || /^(https?|ftp|mailto|tel):/i.test(url)) return url;
}

function element(type, children = [], attrs = {}) {
    const node = new Y.XmlElement(type);
    for (const [key, value] of Object.entries(attrs)) {
        if (value !== undefined) node.setAttribute(key, value);
    }
    if (children.length) node.insert(0, children);
    return node;
}

function text(value, attributes = {}) {
    const node = new Y.XmlText();
    node.insert(0, value, attributes);
    return node;
}

function paragraphs(nodes) {
    const result = [];
    let inline = [];
    const flush = () => {
        if (inline.length) result.push(element('paragraph', inline));
        inline = [];
    };
    for (const node of nodes) {
        if (node instanceof Y.XmlText || node.nodeName === 'hardBreak') inline.push(node);
        else {
            flush();
            result.push(node);
        }
    }
    flush();
    return result;
}

function fromHtml(node, activeMarks = {}, inline = false) {
    if (node.type === 'text') {
        return inline || node.data.trim() ? [text(node.data, activeMarks)] : [];
    }
    if (node.type !== 'tag') return [];
    const {name, attribs, children} = node;
    const mark = marks[name];
    if (mark) {
        const attrs = mark === 'link' ? {href: safeUrl(attribs.href), target: attribs.target, rel: attribs.rel}
            : mark === 'highlight' ? {color: attribs['data-color']} : {};
        return children.flatMap(child => fromHtml(child, {...activeMarks, [mark]: attrs}, true));
    }
    if (name === 'pre') {
        const code = children.find(child => child.name === 'code');
        const language = code?.attribs?.class?.match(/\blanguage-([\w+-]+)/)?.[1];
        return [element('codeBlock', [text(DomUtils.textContent(node))], {language})];
    }
    if (name === 'img' || name === 'figure') {
        const image = name === 'img' ? node : DomUtils.findOne(child => child.name === 'img', children);
        const caption = name === 'figure' && children.find(child => child.name === 'figcaption');
        const attrs = image?.attribs || {};
        if (!safeUrl(attrs.src, true)) return [];
        return [element(blocks[name], caption ? caption.children.flatMap(child => fromHtml(child, {}, true)) : [], {
            src: safeUrl(attrs.src, true), alt: attrs.alt, title: attrs.title
        })];
    }
    if (/^h[1-6]$/.test(name)) {
        return [element('heading', children.flatMap(child => fromHtml(child, {}, true)), {level: Number(name[1])})];
    }
    const type = blocks[name];
    if (!type) return children.flatMap(child => fromHtml(child, activeMarks, inline));
    const content = children.flatMap(child => fromHtml(child, activeMarks, name === 'p'));
    const attrs = name === 'ol' ? {start: Number(attribs.start) || 1, type: attribs.type} : {};
    if (name === 'td' || name === 'th') {
        attrs.colspan = Number(attribs.colspan) || 1;
        attrs.rowspan = Number(attribs.rowspan) || 1;
        if (attribs.colwidth) attrs.colwidth = attribs.colwidth.split(',').map(Number);
    }
    const structured = ['li', 'blockquote', 'td', 'th'].includes(name);
    const entries = structured ? paragraphs(content) : content;
    if (structured && (entries.length === 0 || (name === 'li' && !['paragraph', 'heading'].includes(entries[0].nodeName)))) {
        entries.unshift(element('paragraph'));
    }
    return [element(type, entries, attrs)];
}

function writeEditorHtml(fragment, html, append = false) {
    const content = paragraphs(parseDocument(String(html || '')).children.flatMap(node => fromHtml(node)));
    if (!append) fragment.delete(0, fragment.length);
    if (content.length) fragment.insert(fragment.length, content);
}

function attributes(values) {
    return Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== '')
        .map(([key, value]) => ` ${key}="${escape(String(value))}"`).join('');
}

function toHtml(node) {
    if (node instanceof Y.XmlText) {
        return node.toDelta().map(({insert, attributes: marks = {}}) =>
            Object.entries(marks).reduce((content, [name, attrs]) => {
                const tag = markTags[name.split('--')[0]];
                if (!tag) return content;
                const params = tag === 'a' ? attributes({href: safeUrl(attrs?.href), target: attrs?.target, rel: attrs?.rel})
                    : tag === 'mark' ? attributes({'data-color': attrs?.color, style: /^#[0-9a-f]{3,8}$/i.test(attrs?.color) ? `background-color: ${attrs.color}` : undefined}) : '';
                return `<${tag}${params}>${content}</${tag}>`;
            }, escape(typeof insert === 'string' ? insert : ''))
        ).join('');
    }
    if (!(node instanceof Y.XmlElement)) return '';
    const attrs = node.getAttributes();
    const tag = tags[node.nodeName];
    const content = node.toArray().map(toHtml).join('');
    if (node.nodeName === 'heading') {
        const level = Math.min(6, Math.max(1, Number(attrs.level) || 1));
        return `<h${level}>${content}</h${level}>`;
    }
    if (node.nodeName === 'codeBlock') return `<pre><code${attributes({class: attrs.language && 'language-' + attrs.language})}>${content}</code></pre>`;
    if (tag === 'img' || tag === 'figure') {
        const src = safeUrl(attrs.src, true);
        if (!src) return '';
        const image = `<img${attributes({src})} alt="${escape(String(attrs.alt || ''))}"${attributes({title: attrs.title})}>`;
        return tag === 'img' ? image : `<figure>${image}<figcaption>${content}</figcaption></figure>`;
    }
    if (tag === 'br' || tag === 'hr') return `<${tag}>`;
    if (tag === 'table') return `<table><tbody>${content}</tbody></table>`;
    if (!tag) return content;
    const params = tag === 'ol' ? attributes({start: attrs.start, type: attrs.type})
        : tag === 'td' || tag === 'th' ? attributes({colspan: attrs.colspan, rowspan: attrs.rowspan, colwidth: attrs.colwidth}) : '';
    return `<${tag}${params}>${content}</${tag}>`;
}

function readEditorHtml(fragment) {
    const html = fragment.toArray().map(toHtml).join('');
    return html === '<p></p>' ? '' : html;
}

module.exports = { writeEditorHtml, readEditorHtml };
