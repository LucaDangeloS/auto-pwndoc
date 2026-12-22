'use strict';

const { parseDocument, DomUtils } = require('htmlparser2');
const { escape } = require('lodash');
const { imageSize } = require('image-size');
const { extname } = require('node:path');

const FINDING_IMAGE_FIELDS = ['description', 'observation', 'poc', 'remediation', 'retestEvidence'];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function imageCaptionFromFilename(name) {
    const filename = typeof name === 'string' ? name.trim() : '';
    const extension = extname(filename);
    const caption = extension.length > 1 ? filename.slice(0, -extension.length) : filename;
    return caption.trim().replace(/[\r\n]+/g, ' ') || 'image';
}

function findingImage(body) {
    const {field, name, caption = '', dataUrl} = body;
    if (!FINDING_IMAGE_FIELDS.includes(field)) {
        throw {fn: 'BadParameters', message: 'Select a supported finding image field.'};
    }
    if (typeof name !== 'string' || !name.trim() || name.length > 255 || typeof caption !== 'string' || caption.length > 500) {
        throw {fn: 'BadParameters', message: 'Provide an image name of up to 255 characters and an optional caption of up to 500 characters.'};
    }
    if (typeof dataUrl !== 'string' || dataUrl.length > 4 * Math.ceil(MAX_IMAGE_BYTES / 3) + 32) {
        throw {fn: 'BadParameters', message: 'Provide a base64 PNG or JPEG data URL of up to 8 MiB decoded.'};
    }
    const parts = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
    if (!parts || parts[0] !== dataUrl) throw {fn: 'BadParameters', message: 'Provide a base64 PNG or JPEG data URL.'};
    const [, type, encoded] = parts;
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > MAX_IMAGE_BYTES || bytes.toString('base64') !== encoded) {
        throw {fn: 'BadParameters', message: 'Image data does not match the specified image format or exceeds 8 MiB.'};
    }
    let dimensions;
    try {
        dimensions = imageSize(bytes);
    } catch {
        throw {fn: 'BadParameters', message: 'The image data could not be read as a PNG or JPEG.'};
    }
    if (dimensions.type !== (type === 'jpeg' ? 'jpg' : 'png') || !dimensions.width || !dimensions.height) {
        throw {fn: 'BadParameters', message: 'Image data does not match the specified image format.'};
    }
    return {
        field,
        name: name.trim(),
        caption: caption.trim().replace(/[\r\n]+/g, ' ') || imageCaptionFromFilename(name),
        value: dataUrl
    };
}

function appendFindingImage(html, imageId, caption) {
    const document = parseDocument(html);
    if (DomUtils.findOne(node => node.name === 'img' && node.attribs.src === imageId && node.attribs.alt === caption, document.children)) {
        return html;
    }
    return html + `<img src="${imageId}" alt="${escape(caption)}">`;
}

module.exports = { FINDING_IMAGE_FIELDS, findingImage, imageCaptionFromFilename, appendFindingImage };
