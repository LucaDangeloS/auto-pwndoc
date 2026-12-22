'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

test('CVSS grouping orders severity bands and findings by descending base score', async () => {
    const {groupFindingsBySeverity} = await import('../services/finding-severity.js');
    const input = [0, 4, 9.5, 1, 7, 9, 6.9].map(score => ({score}));
    assert.deepEqual(groupFindingsBySeverity(input, finding => finding.score)
        .map(([severity, findings]) => [severity, findings.map(finding => finding.score)]), [
        ['Critical', [9.5, 9]],
        ['High', [7]],
        ['Medium', [6.9, 4]],
        ['Low', [1]],
        ['Informational', [0]]
    ]);
});
