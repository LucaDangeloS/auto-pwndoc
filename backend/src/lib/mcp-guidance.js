'use strict';

const { createHash } = require('node:crypto');

const DEFAULT_MCP_GUIDANCE = {
    general: `Read the current audit or finding before editing it. Use a focused update tool for a single field and follow the guidance in that field’s input description. Use a bulk update tool when changing several fields together. Write in the audit language.`,

    evidence: `Base edits on the recorded evidence. Preserve literal evidence and distinguish observed results from possible impact. Leave unsupported details and outcomes unspecified.`,

    html: `Write finding text fields as valid HTML, never Markdown. This applies to description, poc, observation, remediation, and retestEvidence.

Use <p> for paragraphs, <strong>/<em> for emphasis, <pre><code> for code blocks, <ul>/<ol>/<li> for lists, and <a href="..."> for links. Keep literal commands, requests, payloads, and values inside <code> or <pre><code>.`,

    libraryUsage: `Prefer existing library wording before writing a finding from scratch. Use search_similar_vulnerabilities or list_vulnerabilities to find a relevant entry, then apply_vulnerability_to_finding when the library entry matches the finding context. After applying library content, adjust only the target-specific evidence and wording that the user or audit evidence supports.`,

    findingFields: `Finding fields (all optional except title on create):
  title                 (string, plain text) Vulnerability title.
  description           (string, HTML) The vulnerable condition and its potential impact.
  poc                   (string, HTML) Existing proof evidence and the observed result.
  observation           (string, HTML) Target-specific conditions actually observed.
  remediation           (string, HTML) Recommended fix or mitigation.
  references            (array of strings) URLs or identifiers such as CVEs, CWEs, or security advisories.
  cvssv3                (string) CVSS 3.1 vector, e.g. "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H".
  cvssv4                (string) CVSS 4.0 vector, e.g. "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N".
  priority              (integer 1-4) Remediation priority: 1=Low 2=Medium 3=High 4=Urgent.
  remediationComplexity (integer 1-3) Fix effort: 1=Low 2=Medium 3=High.
  status                (integer) 0=Completed 1=In progress (default) 2=For review 3=Improvement needed.
  taxonomies            (array of {type, category, subcategory, code}) Vulnerability classification. Use list_taxonomies first and provide an exact existing path; never invent taxonomy values.
  retestEvidence        (string, HTML) Retest observations for retest audits: what was retested and the observed result.
  retestStatus          (string) Retest outcome: "ok"=fixed, "ko"=still vulnerable, "partial"=partially mitigated, "unknown"=not retested (default). Never set ok/ko/partial without explicit retest evidence.`
};

// Older releases saved built-in guidance as if it were a custom setting.
const OLD_DEFAULT_HASHES = {
    "general": [
        "819f46126d6806b8d1a55e7ed65793d6844df69cac4556bdd5a5a13089409391",
        "0da0e4badde41eba3b6600ccbbe611edfd1658ead1f343b17d72aa579163d68c"
    ],
    "evidence": [
        "a3d7c669ff3289ebf564ad2c5355352fbc4c263d8b95e38cd195041e8533d575",
        "eefdc79ff862561620e40a1601bcaa873142e3727b6087bbee47347534353e9f"
    ],
    "findingFields": [
        "00ba1a06cf1e91288a5a82c3f2ec8eb760af9c67ecb034a8548ec4d3b8627949",
        "8b28ba2f19cf7f512375a67e724d5612dbb45d4e57cdddf5fe850ad27c5ff2cf"
    ]
};

function normalizeMcpGuidance(guidance) {
    const source = guidance || {};
    return Object.keys(DEFAULT_MCP_GUIDANCE).reduce((acc, key) => {
        const value = typeof source[key] === 'string' ? source[key].trim().replace(/\r\n/g, '\n') : '';
        const isOldDefault = value && OLD_DEFAULT_HASHES[key]?.includes(createHash('sha256').update(value).digest('hex'));
        acc[key] = value && !isOldDefault ? value : DEFAULT_MCP_GUIDANCE[key];
        return acc;
    }, {});
}

function section(title, text) {
    return `${title}:\n${text}`;
}

function buildReportStyleGuide(guidance) {
    const g = normalizeMcpGuidance(guidance);
    return [
        section('General conventions', g.general),
        section('Evidence and traceability', g.evidence),
        section('Vulnerability library usage', g.libraryUsage)
    ].join('\n\n');
}

function buildFindingFieldsDoc(guidance) {
    const g = normalizeMcpGuidance(guidance);
    return [
        g.findingFields,
        section('HTML format', g.html)
    ].join('\n\n');
}

module.exports = {
    DEFAULT_MCP_GUIDANCE,
    normalizeMcpGuidance,
    buildReportStyleGuide,
    buildFindingFieldsDoc
};
