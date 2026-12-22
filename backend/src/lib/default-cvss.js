'use strict';

function defaultCvss(settings) {
    return settings?.report?.public?.defaultCvssVersion === '4.0'
        ? {version: '4.0', field: 'cvssv4', inactiveField: 'cvssv3'}
        : {version: '3.1', field: 'cvssv3', inactiveField: 'cvssv4'};
}

module.exports = defaultCvss;
