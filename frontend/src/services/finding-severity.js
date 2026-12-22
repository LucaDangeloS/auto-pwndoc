export function severityForScore(score) {
    if (score >= 9) return 'Critical';
    if (score >= 7) return 'High';
    if (score >= 4) return 'Medium';
    if (score > 0) return 'Low';
    return 'Informational';
}

export function groupFindingsBySeverity(findings, scoreFor) {
    const groups = new Map(
        ['Critical', 'High', 'Medium', 'Low', 'Informational'].map(severity => [severity, []])
    );
    const scored = findings.map(finding => ({finding, score: scoreFor(finding)}));
    scored.sort((a, b) => b.score - a.score);
    for (const {finding, score} of scored) groups.get(severityForScore(score)).push(finding);
    return [...groups].filter(([, findings]) => findings.length > 0);
}
