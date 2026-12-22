'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');

async function main() {
    let handleError;
    let refreshCalls = 0;
    const retried = [];
    const api = {
        get: async () => { refreshCalls++; },
        request: async config => { retried.push(config); },
        interceptors: { response: { use: (_, onError) => { handleError = onError; } } }
    };
    const source = fs.readFileSync(path.join(__dirname, '../boot/axios.js'), 'utf8');
    runInNewContext(source.replace(/^import .*|^export \{ api \}/gm, '').replace('export default boot', 'boot'), {
        axios: {create: () => api},
        window: {location: {origin: 'http://localhost'}},
        boot: () => {}
    });

    for (const [url, method, datas] of [
        ['users/me', 'put', 'Current password is invalid'],
        ['users/token', 'post', 'Authentication Failed.']
    ]) {
        const error = {response: {status: 401, data: {datas}}, config: {url, method}};
        await assert.rejects(handleError(error), actual => actual === error);
    }
    assert.equal(refreshCalls, 0);

    const expiredProfileSave = {response: {status: 401}, config: {url: 'users/me', method: 'put'}};
    const expiredProfileLoad = {response: {status: 401}, config: {url: 'users/me', method: 'get'}};
    await Promise.all([handleError(expiredProfileSave), handleError(expiredProfileLoad)]);
    assert.equal(refreshCalls, 1);
    assert.deepEqual(retried, [expiredProfileSave.config, expiredProfileLoad.config]);
    await assert.rejects(handleError(expiredProfileSave), actual => actual === expiredProfileSave);
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
