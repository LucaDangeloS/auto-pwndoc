'use strict';

const CVSS31 = require('./cvsscalc31');
const CVSS40 = require('./cvsscalc40');
const { htmlToContextText, localeToLanguage } = require('./ai-service');

const SEVERITY_FIELDS = {
    criticalSummary: 'Critical',
    highSummary: 'High',
    mediumSummary: 'Medium',
    lowSummary: 'Low',
    informativeSummary: 'Informative'
};

function findingSummarySeverity(finding, defaultCvssVersion) {
    // Match the base-severity selection used in the executive summary editor.
    const cvss = defaultCvssVersion === '4.0' && finding.cvssv4
        ? CVSS40.calculateCVSSFromVector(finding.cvssv4)
        : CVSS31.calculateCVSSFromVector(finding.cvssv3);
    if (!cvss?.success || !cvss.baseSeverity || cvss.baseSeverity === 'None') {
        return { severity: 'Informative', score: cvss?.success ? cvss.baseMetricScore : null };
    }
    return { severity: cvss.baseSeverity, score: cvss.baseMetricScore };
}

function severityPrefix(severity, count, locale) {
    const language = locale.toLowerCase().split(/[-_]/)[0];
    const index = Object.values(SEVERITY_FIELDS).indexOf(severity);
    if (language === 'es') {
        const label = ['crítica', 'alta', 'media', 'baja', 'informativa'][index];
        if (count === 1) return `Se ha detectado 1 vulnerabilidad de severidad ${label}, relacionada con`;
        return `Se han detectado ${count} vulnerabilidades de severidad ${label}, relacionadas con`;
    }
    if (language === 'de') {
        const label = ['kritisch', 'hoch', 'mittel', 'niedrig', 'informativ'][index];
        if (count === 1) return `Es wurde 1 Schwachstelle mit Schweregrad ${label} festgestellt, im Zusammenhang mit`;
        return `Es wurden ${count} Schwachstellen mit Schweregrad ${label} festgestellt, im Zusammenhang mit`;
    }
    const label = severity.toLowerCase();
    if (count === 1) return `1 ${label} severity vulnerability was detected, related to`;
    return `${count} ${label} severity vulnerabilities were detected, related to`;
}

function buildExecutiveSummaryContext(audit, defaultCvssVersion) {
    const summary = audit.executiveSummary || {};
    const locale = audit.language || 'en-GB';
    const findings = (audit.findings || []).map(finding => {
        const { severity, score } = findingSummarySeverity(finding, defaultCvssVersion);
        const title = htmlToContextText(finding.title, 300) || 'Untitled';
        const description = htmlToContextText(finding.description, 800);
        const scoreLabel = score != null && score !== '' ? ` (CVSS: ${score})` : '';
        const line = `- [${severity}${scoreLabel}] ${title}` +
            (description ? `\n  Description: ${description}` : '');
        return { severity, line };
    });

    return {
        auditName: audit.name || '',
        locale,
        language: localeToLanguage(locale),
        overallRisk: summary.overallRisk || '',
        auditContext: htmlToContextText(audit.summary, 4000),
        currentContent: summary.summary || '',
        findingsDigest: findings.map(finding => finding.line).join('\n'),
        severitySummaries: Object.fromEntries(Object.entries(SEVERITY_FIELDS).map(([field, severity]) => {
            const matches = findings.filter(finding => finding.severity === severity);
            return [field, {
                severity,
                applicable: matches.length > 0,
                severityCount: matches.length,
                severityPrefix: matches.length ? severityPrefix(severity, matches.length, locale) : '',
                currentContent: summary[field] || '',
                findingsDigest: matches.map(finding => finding.line).join('\n')
            }];
        }))
    };
}

module.exports = { SEVERITY_FIELDS, findingSummarySeverity, buildExecutiveSummaryContext };
