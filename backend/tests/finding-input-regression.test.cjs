'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const normalizeFindingScope = require('../src/lib/finding-scope');
const { findingScopeLines } = normalizeFindingScope;
const { findingImage, imageCaptionFromFilename, appendFindingImage } = require('../src/lib/finding-image');
const html2ooxml = require('../src/lib/html2ooxml');
const Y = require('yjs');
const { writeEditorHtml, readEditorHtml } = require('../src/lib/finding-editor-html');

const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0PYAAAAASUVORK5CYII=';

test('scope formats legacy line breaks and numbered lists as one bullet per asset', () => {
    const input = '1. https://example.test/a\r\n192.0.2.1<ol><li><strong>db</strong><br><em>api</em></li></ol><h2>Web</h2>';
    const formatted = normalizeFindingScope(input);
    assert.equal(formatted, '<ul><li><p>https://example.test/a</p></li><li><p>192.0.2.1</p></li><li><p><strong>db</strong></p></li><li><p><em>api</em></p></li><li><h2>Web</h2></li></ul>');
    assert.equal(findingScopeLines(formatted), 'https://example.test/a\n192.0.2.1\ndb\napi\nWeb');
    assert.equal(normalizeFindingScope(formatted), formatted);
    assert.equal((html2ooxml(formatted, '', [], 42).match(/<w:numId w:val="42"\/>/g) || []).length, 5);
});

test('image append preserves existing evidence and is idempotent after editor serialization', () => {
    const image = findingImage({field: 'poc', name: 'image.png', dataUrl});
    assert.equal(image.caption, 'image');
    const html = '<p>Evidence</p><img class="custom-image" src="image-id" alt="image.png">';
    assert.equal(appendFindingImage(html, 'image-id', 'image.png'), html);
    assert.equal(appendFindingImage(html, 'another-id', 'A & B'), html + '<img src="another-id" alt="A &amp; B">');
    assert.throws(() => findingImage({field: 'poc', name: 'image.png', dataUrl: dataUrl.replace('image/png', 'image/jpeg')}),
        err => err.fn === 'BadParameters');
});

test('default image captions omit only the final extension and keep explicit captions', () => {
    const upload = {field: 'poc', name: 'response.v2.PNG', dataUrl};
    assert.equal(imageCaptionFromFilename('screenshot.jpg'), 'screenshot');
    assert.equal(imageCaptionFromFilename('clipboard'), 'clipboard');
    assert.equal(imageCaptionFromFilename(), 'image');
    assert.equal(findingImage(upload).caption, 'response.v2');
    assert.equal(findingImage({...upload, caption: 'Original screenshot.png'}).caption, 'Original screenshot.png');
});

test('collaborative HTML keeps rich marks and evidence through concurrent edits and reload', () => {
    const first = new Y.Doc();
    const second = new Y.Doc();
    const reloaded = new Y.Doc();
    try {
        writeEditorHtml(first.getXmlFragment('description'), '<p>Finding <strong>evidence</strong></p><img src="saved-image" alt="Proof">');
        Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
        first.getXmlFragment('description').get(0).get(0).insert(0, 'First ');
        const secondText = second.getXmlFragment('description').get(0).get(0);
        secondText.insert(secondText.length, 'shared ');
        Y.applyUpdate(reloaded, Y.mergeUpdates([Y.encodeStateAsUpdate(first), Y.encodeStateAsUpdate(second)]));
        assert.equal(readEditorHtml(reloaded.getXmlFragment('description')),
            '<p>First Finding shared <strong>evidence</strong></p><img src="saved-image" alt="Proof">');
    } finally {
        for (const doc of [first, second, reloaded]) doc.destroy();
    }
});
