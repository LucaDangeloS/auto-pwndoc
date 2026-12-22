'use strict';

module.exports = function(app) {
    var https = require('https');
    var jwt = require('jsonwebtoken');
    var config = require('../config/config.json')[process.env.NODE_ENV || 'dev'];
    var auth = require('../lib/auth');
    var mcpAuth = require('../lib/mcp-auth');
    var CVSS31 = require('../lib/cvsscalc31');
    var CVSS40 = require('../lib/cvsscalc40');
    var Settings = require('mongoose').model('Settings');
    var { getFieldGenerationPrompts } = require('../lib/ai-service');
    var { buildReportStyleGuide, buildFindingFieldsDoc, EXECUTIVE_SUMMARY_GUIDANCE, FINDING_SCOPE_GUIDANCE } = require('../lib/mcp-guidance');
    const { SEVERITY_FIELDS } = require('../lib/executive-summary');
    const defaultCvss = require('../lib/default-cvss');
    const { FINDING_IMAGE_FIELDS } = require('../lib/finding-image');

    var SERVER_INFO = {
        name: 'autopwndoc-mcp',
        version: '1.0.0'
    };

    var PROTOCOL_VERSION = '2025-03-26';
    var TAXONOMY_GUIDANCE = 'For taxonomies, call list_taxonomies first. Each {type, category, subcategory, code} object must exactly match an existing path; the server rejects invented values.';

    function firstTaxonomy(row) {
        return (row && Array.isArray(row.taxonomies) && row.taxonomies[0]) || {};
    }

    function findingSeverity(finding, cvss) {
        try {
            if (cvss.field === 'cvssv4' && finding.cvssv4) {
                var r4 = CVSS40.calculateCVSSFromVector(finding.cvssv4);
                if (r4 && r4.success) return { cvssScore: parseFloat(r4.baseMetricScore), severity: r4.baseSeverity };
            }
        } catch (_) {}
        try {
            if (finding.cvssv3) {
                var r3 = CVSS31.calculateCVSSFromVector(finding.cvssv3);
                if (r3 && r3.success) return { cvssScore: parseFloat(r3.baseMetricScore), severity: r3.baseSeverity };
            }
        } catch (_) {}
        return { cvssScore: null, severity: 'N/A' };
    }

    function cvssSchema(field) {
        const version = field === 'cvssv4' ? '4.0' : '3.1';
        return {type: 'string', pattern: `^(?:CVSS:${version.replace('.', '\\.')}\/.+)?$`};
    }

    function validCvssValue(value, cvss) {
        if (typeof value !== 'string') return false;
        if (!value) return true;
        if (!value.startsWith(`CVSS:${cvss.version}/`)) return false;
        const calculator = cvss.field === 'cvssv4' ? CVSS40 : CVSS31;
        return calculator.calculateCVSSFromVector(value).success;
    }

    const focusedUpdates = {
        update_finding_title: { finding: true, field: 'title', label: 'title' },
        update_finding_description: { finding: true, field: 'description', label: 'description' },
        update_finding_observation: { finding: true, field: 'observation', label: 'observation' },
        update_finding_poc: { finding: true, field: 'poc', label: 'proof of concept' },
        update_finding_remediation: { finding: true, field: 'remediation', label: 'remediation' },
        update_finding_retest_evidence: { finding: true, field: 'retestEvidence', label: 'retest evidence' },
        update_finding_references: { finding: true, field: 'references', label: 'references' },
        update_finding_scope: { finding: true, field: 'scope', label: 'affected assets' },
        update_finding_cvssv3: { finding: true, field: 'cvssv3', label: 'CVSS 3.1 vector' },
        update_finding_cvssv4: { finding: true, field: 'cvssv4', label: 'CVSS 4.0 vector' },
        update_audit_executive_summary: { field: 'executiveSummary', label: 'executive summary body', summaryKey: 'summary' },
        update_audit_retest_summary: { field: 'retestSummary', label: 'retest summary' },
        ...Object.fromEntries(Object.entries(SEVERITY_FIELDS).map(([field, label]) => {
            const severity = label.toLowerCase();
            return ['update_audit_' + severity + '_summary', { field, label: severity + ' severity summary', summaryKey: field }];
        }))
    };

    function focusedTool(name, spec, aiPromptSettings) {
        const { finding, field, label, summaryKey } = spec;
        const [system, user] = field === 'scope' ? [] : getFieldGenerationPrompts(field, aiPromptSettings);
        const description = field === 'scope' ? FINDING_SCOPE_GUIDANCE : [
            summaryKey ? EXECUTIVE_SUMMARY_GUIDANCE
                : 'Use the integrated generation templates below as writing guidance. Substitute the tags with the current audit and field context.',
            'System prompt:\n' + system,
            'User prompt:\n' + user
        ].join('\n\n');
        const properties = { auditId: { type: 'string', minLength: 1 } };
        if (finding) properties.findingId = { type: 'string', minLength: 1 };
        properties[field] = field === 'references'
            ? { type: 'array', items: { type: 'string' }, description }
            : { type: 'string', description };
        if (field === 'cvssv3' || field === 'cvssv4') Object.assign(properties[field], cvssSchema(field));
        if (field === 'title') properties[field].minLength = 1;

        return {
            name,
            description: 'Replace only the ' + label + ' in ' + (finding ? 'a finding.' : 'an audit.') +
                (summaryKey ? ' Call get_audit_executive_summary_context first and follow the field prompts.' : ''),
            inputSchema: {
                type: 'object',
                properties,
                required: Object.keys(properties),
                additionalProperties: false
            }
        };
    }

    function validFocusedArgs({ finding, field }, args) {
        if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
        const required = finding ? ['auditId', 'findingId', field] : ['auditId', field];
        if (Object.keys(args).length !== required.length || !required.every(key => Object.hasOwn(args, key))) return false;
        if (typeof args.auditId !== 'string' || !args.auditId.trim()) return false;
        if (finding && (typeof args.findingId !== 'string' || !args.findingId.trim())) return false;
        const value = args[field];
        if (field === 'references') return Array.isArray(value) && value.every(item => typeof item === 'string');
        return typeof value === 'string' && (field !== 'title' || Boolean(value.trim()));
    }

    function updateFocusedField({ finding, field, summaryKey }, args, actor) {
        const value = args[field];
        const fields = summaryKey ? { executiveSummaryPatch: { [summaryKey]: value } } : { [field]: value };
        const name = finding ? 'update_finding' : 'update_audit_general';
        return callTool(name, { auditId: args.auditId, findingId: args.findingId, fields }, actor);
    }

    function buildTools(findingFieldsDoc, aiPromptSettings, cvss) {
        const fieldsSchema = {
            type: 'object',
            properties: {
                [cvss.field]: {...cvssSchema(cvss.field), description: `CVSS ${cvss.version} vector, the configured default.`},
                scope: {type: 'string', description: FINDING_SCOPE_GUIDANCE}
            },
            not: {required: [cvss.inactiveField]}
        };
        return [
            ...Object.entries(focusedUpdates)
                .filter(([, spec]) => spec.field !== cvss.inactiveField)
                .map(([name, spec]) => focusedTool(name, spec, aiPromptSettings)),
            {
            name: 'list_audits',
            description: 'List audits visible to the user who owns the MCP API key. Optionally filter by finding title. Returns id, name, date, client, language, template, type, state, creator, and collaborators for each audit.',
            inputSchema: {
                type: 'object',
                properties: { findingTitle: { type: 'string', description: 'Return only audits that contain a finding whose title matches this substring.' } }
            }
        },
        {
            name: 'get_audit',
            description: 'Get the full audit, including the configured defaultCvssVersion and all findings. Each finding includes a computed CVSS score and severity alongside its saved vectors. For just the findings, use get_all_findings or get_finding.',
            inputSchema: {
                type: 'object',
                required: ['auditId'],
                properties: { auditId: { type: 'string' } }
            }
        },
        {
            name: 'get_audit_executive_summary_context',
            description: 'Get the context used by the local executive summary editor. Returns the audit language, selected risk, audit context, current executive summary body and complete findings digest. Each severity field includes its applicability, existing text, the findings for that band, and the exact localized sentence prefix already rendered by the report. Call this before drafting an executive or severity summary.',
            inputSchema: {
                type: 'object',
                required: ['auditId'],
                properties: { auditId: { type: 'string', minLength: 1 } },
                additionalProperties: false
            }
        },
        {
            name: 'update_audit_general',
            description: 'Update audit general fields such as name, application name, dates, client, collaborators, scope names, retest status, and executive summary.',
            inputSchema: {
                type: 'object',
                required: ['auditId', 'fields'],
                properties: { auditId: { type: 'string' }, fields: { type: 'object', description: 'General audit fields. An executiveSummary object replaces the whole summary. Get the executive summary context first and follow the focused tools’ field prompts. Use a focused tool to edit a single summary.' } }
            }
        },
        {
            name: 'get_audit_network',
            description: 'Get the audit network/scope structure.',
            inputSchema: {
                type: 'object',
                required: ['auditId'],
                properties: { auditId: { type: 'string' } }
            }
        },
        {
            name: 'update_audit_network',
            description: 'Update the audit network/scope structure.',
            inputSchema: {
                type: 'object',
                required: ['auditId', 'scope'],
                properties: { auditId: { type: 'string' }, scope: { type: 'array', items: { type: 'object' } } }
            }
        },
        {
            name: 'list_findings',
            description: 'List all findings in an audit with a concise summary per finding: id, title, severity label, CVSS score, CVSS vectors, status, priority, remediationComplexity, and taxonomies. Text content fields (description, poc, observation, remediation) are intentionally omitted. Call get_finding for a single finding\'s full content, or get_all_findings to retrieve every finding\'s complete fields at once.',
            inputSchema: {
                type: 'object',
                required: ['auditId'],
                properties: { auditId: { type: 'string' } }
            }
        },
        {
            name: 'list_taxonomies',
            description: 'List the approved finding taxonomy hierarchy. Choose an exact existing type, category, subcategory, and code from this result when creating or updating a finding. Do not invent taxonomy values.',
            inputSchema: { type: 'object', properties: {} }
        },
        {
            name: 'get_finding',
            description: 'Get one finding with all its fields, including the HTML-formatted text fields (description, poc, observation, remediation), references, CVSS vectors, taxonomy, status, and custom fields. The poc field holds proof-of-concept evidence and reproduction steps. Call this before updating a finding to inspect its current state.',
            inputSchema: {
                type: 'object',
                required: ['auditId', 'findingId'],
                properties: { auditId: { type: 'string' }, findingId: { type: 'string' } }
            }
        },
        {
            name: 'get_all_findings',
            description: 'Get every finding in an audit with complete field detail — same shape as get_finding, for all findings at once. Use this instead of calling get_finding in a loop. Ideal for bulk review, generating summaries, or deciding what to update across multiple findings.',
            inputSchema: {
                type: 'object',
                required: ['auditId'],
                properties: { auditId: { type: 'string' } }
            }
        },
        {
            name: 'create_finding',
            description: `Create a new finding (vulnerability) in an audit. The fields object must include title.\n\n${TAXONOMY_GUIDANCE}\n\n${findingFieldsDoc}`,
            inputSchema: {
                type: 'object',
                required: ['auditId', 'fields'],
                properties: { auditId: { type: 'string' }, fields: { ...fieldsSchema, description: 'Finding fields. Must include title. See tool description for all available fields and the HTML format requirement.' } }
            }
        },
        {
            name: 'update_finding',
            description: `Update any editable field of a finding. Only the fields provided are changed; omitted fields are left as-is. Call get_finding first to see the current state.\n\n${TAXONOMY_GUIDANCE}\n\n${findingFieldsDoc}`,
            inputSchema: {
                type: 'object',
                required: ['auditId', 'findingId', 'fields'],
                properties: { auditId: { type: 'string' }, findingId: { type: 'string' }, fields: { ...fieldsSchema, description: 'Fields to update. Use a focused update_finding_* tool for the guidance for an individual field.' } }
            }
        },
        {
            name: 'upload_finding_image',
            description: 'Upload an existing PNG or JPEG and append it to a finding text field. The image appears in the editor and in reports whose templates include image placeholders for that field. Pass locally read image bytes as a base64 data URL. Repeating the same attachment to the same field with the same caption is safe.',
            inputSchema: {
                type: 'object',
                required: ['auditId', 'findingId', 'field', 'name', 'dataUrl'],
                properties: {
                    auditId: {type: 'string', minLength: 1},
                    findingId: {type: 'string', minLength: 1},
                    field: {type: 'string', enum: FINDING_IMAGE_FIELDS},
                    name: {type: 'string', minLength: 1, maxLength: 255, description: 'File name. The default caption omits the extension.'},
                    dataUrl: {type: 'string', description: 'Base64 data URL beginning with data:image/png;base64, or data:image/jpeg;base64,. The decoded image may be up to 8 MiB.'},
                    caption: {type: 'string', maxLength: 500}
                },
                additionalProperties: false
            }
        },
        {
            name: 'delete_finding',
            description: 'Permanently delete a finding from an audit.',
            inputSchema: {
                type: 'object',
                required: ['auditId', 'findingId'],
                properties: { auditId: { type: 'string' }, findingId: { type: 'string' } }
            }
        },
        {
            name: 'list_vulnerabilities',
            description: 'List known vulnerabilities from the vulnerability database. Provide locale (e.g. "en-US") for locale-specific flattened details including title, description, and remediation. Optional query filters by title or text substring.',
            inputSchema: {
                type: 'object',
                properties: { locale: { type: 'string' }, query: { type: 'string' } }
            }
        },
        {
            name: 'search_similar_vulnerabilities',
            description: 'Semantic search over the vulnerability database using the embedding index (requires an embedding model configured in Settings). Returns matching vulnerabilities with similarity scores. Use this to find relevant library entries before creating or populating a finding.',
            inputSchema: {
                type: 'object',
                required: ['query'],
                properties: { query: { type: 'string', description: 'Natural language description of the vulnerability to search for.' }, locale: { type: 'string' } }
            }
        },
        {
            name: 'apply_vulnerability_to_finding',
            description: 'Overwrite a finding\'s fields (title, description, poc, observation, remediation, references, taxonomies, CVSS) with data from a known vulnerability in the library, in the specified locale. Use search_similar_vulnerabilities or list_vulnerabilities to find the vulnerability id first.',
            inputSchema: {
                type: 'object',
                required: ['auditId', 'findingId', 'vulnerabilityId'],
                properties: { auditId: { type: 'string' }, findingId: { type: 'string' }, vulnerabilityId: { type: 'string' }, locale: { type: 'string', description: 'Locale to use, e.g. "en-US". Defaults to the first available locale.' } }
            }
        }
        ];
    }

    function response(id, result) {
        return { jsonrpc: '2.0', id: id === undefined ? null : id, result };
    }

    function errorResponse(id, code, message, data) {
        var error = { code, message };
        if (data !== undefined) error.data = data;
        return { jsonrpc: '2.0', id: id === undefined ? null : id, error };
    }

    function contentResult(data) {
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    }

    function makeServiceCookie(actor) {
        var token = jwt.sign(actor, auth.jwtSecret, { expiresIn: '5m' });
        return 'token=JWT ' + token;
    }

    function internalRequest(method, path, body, actor) {
        return new Promise((resolve, reject) => {
            var payload = body === undefined ? null : JSON.stringify(body);
            var req = https.request({
                hostname: config.host || '127.0.0.1',
                port: config.port,
                path,
                method,
                rejectUnauthorized: false,
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'Cookie': makeServiceCookie(actor)
                }
            }, (res) => {
                var chunks = '';
                res.on('data', chunk => { chunks += chunk; });
                res.on('end', () => {
                    var parsed = chunks;
                    try { parsed = chunks ? JSON.parse(chunks) : null; } catch (_) {}

                    if (res.statusCode >= 200 && res.statusCode < 300) {
                        resolve(parsed && parsed.datas !== undefined ? parsed.datas : parsed);
                    }
                    else {
                        const message = typeof parsed?.datas === 'string' ? parsed.datas : `API request failed with status ${res.statusCode}`;
                        reject(new Error(message));
                    }
                });
            });

            req.on('error', reject);
            if (payload) req.write(payload);
            req.end();
        });
    }

    function encodeQuery(params) {
        var search = new URLSearchParams();
        Object.keys(params || {}).forEach(key => {
            if (params[key] !== undefined && params[key] !== null && params[key] !== '') search.append(key, params[key]);
        });
        var text = search.toString();
        return text ? '?' + text : '';
    }

    function filterVulnerabilities(rows, query) {
        if (!query) return rows;
        var needle = query.toLowerCase();
        return (rows || []).filter(row => JSON.stringify(row).toLowerCase().includes(needle));
    }

    async function callTool(name, args, actor) {
        args = args || {};

        if (name === 'list_audits') {
            return internalRequest('GET', '/api/audits' + encodeQuery({ findingTitle: args.findingTitle }), undefined, actor);
        }
        if (name === 'get_audit') {
            var audit = await internalRequest('GET', '/api/audits/' + encodeURIComponent(args.auditId), undefined, actor);
            const cvss = defaultCvss(await Settings.getAll());
            if (audit && Array.isArray(audit.findings)) {
                audit.findings = audit.findings.map(f => Object.assign({}, f, findingSeverity(f, cvss)));
            }
            return {...audit, defaultCvssVersion: cvss.version};
        }
        if (name === 'get_audit_executive_summary_context') {
            if (typeof args.auditId !== 'string' || !args.auditId.trim()) throw new Error('auditId is required');
            return internalRequest('GET', '/api/audits/' + encodeURIComponent(args.auditId) + '/executive-summary-context', undefined, actor);
        }
        if (name === 'update_audit_general') {
            return internalRequest('PUT', '/api/audits/' + encodeURIComponent(args.auditId) + '/general', args.fields || {}, actor);
        }
        if (name === 'get_audit_network') {
            return internalRequest('GET', '/api/audits/' + encodeURIComponent(args.auditId) + '/network', undefined, actor);
        }
        if (name === 'update_audit_network') {
            return internalRequest('PUT', '/api/audits/' + encodeURIComponent(args.auditId) + '/network', { scope: args.scope || [] }, actor);
        }
        if (name === 'list_findings') {
            var audit = await internalRequest('GET', '/api/audits/' + encodeURIComponent(args.auditId), undefined, actor);
            const cvss = defaultCvss(await Settings.getAll());
            return (audit.findings || []).map(finding => {
                var taxonomy = firstTaxonomy(finding);
                var sev = findingSeverity(finding, cvss);
                return {
                    _id: finding._id,
                    identifier: finding.identifier,
                    title: finding.title,
                    severity: sev.severity,
                    cvssScore: sev.cvssScore,
                    cvssv3: finding.cvssv3,
                    cvssv4: finding.cvssv4,
                    taxonomies: finding.taxonomies || [],
                    category: taxonomy.type || '',
                    vulnType: taxonomy.category || '',
                    priority: finding.priority,
                    remediationComplexity: finding.remediationComplexity,
                    status: finding.status,
                    retestStatus: finding.retestStatus
                };
            });
        }
        if (name === 'list_taxonomies') {
            return internalRequest('GET', '/api/data/vulnerability-taxonomy/hierarchy', undefined, actor);
        }
        if (name === 'get_all_findings') {
            var audit = await internalRequest('GET', '/api/audits/' + encodeURIComponent(args.auditId), undefined, actor);
            const cvss = defaultCvss(await Settings.getAll());
            return (audit.findings || []).map(f => Object.assign({}, f, findingSeverity(f, cvss)));
        }
        if (name === 'get_finding') {
            return internalRequest('GET', '/api/audits/' + encodeURIComponent(args.auditId) + '/findings/' + encodeURIComponent(args.findingId), undefined, actor);
        }
        if (name === 'create_finding') {
            await checkFindingCvssFields(args.fields);
            return internalRequest('POST', '/api/audits/' + encodeURIComponent(args.auditId) + '/findings', args.fields || {}, actor);
        }
        if (name === 'update_finding') {
            await checkFindingCvssFields(args.fields);
            return internalRequest('PUT', '/api/audits/' + encodeURIComponent(args.auditId) + '/findings/' + encodeURIComponent(args.findingId), args.fields || {}, actor);
        }
        if (name === 'upload_finding_image') {
            const {auditId, findingId, field, name, dataUrl, caption} = args;
            if (typeof auditId !== 'string' || !auditId.trim() || typeof findingId !== 'string' || !findingId.trim()) {
                throw new Error('auditId and findingId are required');
            }
            const path = '/api/audits/' + encodeURIComponent(auditId) + '/findings/' + encodeURIComponent(findingId) + '/images';
            return internalRequest('POST', path, {field, name, dataUrl, caption}, actor);
        }
        if (name === 'delete_finding') {
            return internalRequest('DELETE', '/api/audits/' + encodeURIComponent(args.auditId) + '/findings/' + encodeURIComponent(args.findingId), undefined, actor);
        }
        if (name === 'list_vulnerabilities') {
            var path = args.locale ? '/api/vulnerabilities/' + encodeURIComponent(args.locale) : '/api/vulnerabilities';
            return filterVulnerabilities(await internalRequest('GET', path, undefined, actor), args.query);
        }
        if (name === 'search_similar_vulnerabilities') {
            return internalRequest('POST', '/api/ai/search-similar', { query: args.query, locale: args.locale }, actor);
        }
        if (name === 'apply_vulnerability_to_finding') {
            var vulnerabilities = await internalRequest('GET', '/api/vulnerabilities', undefined, actor);
            var vulnerability = (vulnerabilities || []).find(v => String(v._id) === String(args.vulnerabilityId));
            if (!vulnerability) throw new Error('Vulnerability not found');

            var locale = args.locale || 'en-GB';
            var detail = (vulnerability.details || []).find(d => d.locale === locale) || (vulnerability.details || []).find(d => d.title);
            if (!detail) throw new Error('Vulnerability detail not found');
            var taxonomy = firstTaxonomy(vulnerability);

            const cvss = defaultCvss(await Settings.getAll());
            var fields = {
                title: detail.title,
                taxonomies: vulnerability.taxonomies || [],
                vulnType: taxonomy.category || '',
                description: detail.description,
                observation: detail.observation,
                remediation: detail.remediation,
                references: detail.references || [],
                customFields: detail.customFields || [],
                ...(vulnerability[cvss.field] && validCvssValue(vulnerability[cvss.field], cvss)
                    ? {[cvss.field]: vulnerability[cvss.field]} : {}),
                priority: vulnerability.priority,
                remediationComplexity: vulnerability.remediationComplexity,
                category: taxonomy.type || ''
            };
            return internalRequest('PUT', '/api/audits/' + encodeURIComponent(args.auditId) + '/findings/' + encodeURIComponent(args.findingId), fields, actor);
        }

        throw new Error('Unknown tool: ' + name);
    }

    async function checkFindingCvssFields(fields) {
        if (!fields || !['cvssv3', 'cvssv4'].some(field => Object.hasOwn(fields, field))) return;
        const cvss = defaultCvss(await Settings.getAll());
        if (Object.hasOwn(fields, cvss.inactiveField)) {
            throw new Error(`The configured CVSS version is ${cvss.version}. Use the ${cvss.field} field.`);
        }
        if (!validCvssValue(fields[cvss.field], cvss)) {
            throw new Error(`Provide a valid CVSS ${cvss.version} vector or an empty string.`);
        }
    }

    async function handleMessage(message, actor) {
        if (!message || message.jsonrpc !== '2.0') return errorResponse(message && message.id, -32600, 'Invalid Request');
        if (!message.method) return errorResponse(message.id, -32600, 'Missing method');
        if (message.id === undefined) return null;

        try {
            if (message.method === 'initialize') {
                const settings = await Settings.getAll();
                return response(message.id, {
                    protocolVersion: PROTOCOL_VERSION,
                    capabilities: { tools: {} },
                    serverInfo: SERVER_INFO,
                    instructions: buildReportStyleGuide(settings?.mcp?.guidance)
                });
            }
            if (message.method === 'ping') {
                return response(message.id, {});
            }
            if (message.method === 'tools/list') {
                var settings = await Settings.getAll();
                const cvss = defaultCvss(settings);
                return response(message.id, { tools: buildTools(buildFindingFieldsDoc(settings?.mcp?.guidance, cvss), settings?.ai?.private || {}, cvss) });
            }
            if (message.method === 'tools/call') {
                var params = message.params || {};
                if (!params.name) return errorResponse(message.id, -32602, 'Missing tool name');
                const args = params.arguments ?? {};
                if (Object.hasOwn(focusedUpdates, params.name)) {
                    const spec = focusedUpdates[params.name];
                    if (!validFocusedArgs(spec, args)) return errorResponse(message.id, -32602, 'Invalid arguments for ' + params.name);
                    return response(message.id, contentResult(await updateFocusedField(spec, args, actor)));
                }
                var result = await callTool(params.name, args, actor);
                return response(message.id, contentResult(result));
            }

            return errorResponse(message.id, -32601, 'Method not found');
        }
        catch (err) {
            return response(message.id, { content: [{ type: 'text', text: err.message || 'Tool execution failed' }], isError: true });
        }
    }

    app.post('/api/mcp', mcpAuth, async function(req, res) {
        try {
            var body = req.body;
            if (Array.isArray(body)) {
                var results = (await Promise.all(body.map(message => handleMessage(message, req.mcpActor)))).filter(Boolean);
                if (results.length === 0) return res.status(202).end();
                return res.json(results);
            }

            var result = await handleMessage(body, req.mcpActor);
            if (!result) return res.status(202).end();
            return res.json(result);
        }
        catch (err) {
            return res.status(500).json(errorResponse(null, -32603, err.message || 'Internal error'));
        }
    });
};
