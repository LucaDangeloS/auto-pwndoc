const scopeBlocks = 'p, li, ul, ol, div, pre, blockquote, h1, h2, h3, h4, h5, h6, tr, td, th';

function baseUrl(value) {
    if (!/^[a-z][a-z\d+.-]*:\/\/\S+$/i.test(value)) return '';
    try {
        const url = new URL(value);
        return url.host ? `${url.protocol}//${url.host}` : '';
    } catch {
        return '';
    }
}

function scopeText(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1) return '';
    if (node.matches('script, style')) return '';
    if (node.matches('br')) return '\n';
    const linkedUrl = node.matches('a') && baseUrl(node.getAttribute('href') || '');
    if (linkedUrl) return `\n${linkedUrl}\n`;
    const text = Array.from(node.childNodes, scopeText).join('');
    return node.matches(scopeBlocks) ? `\n${text}\n` : text;
}

export function findingScopes(scope) {
    if (!scope?.trim()) return [];
    const template = document.createElement('template');
    template.innerHTML = scope;
    const list = template.content.children.length === 1 && template.content.firstElementChild;
    if (list && list.matches('ul') && !list.querySelector('li li')) {
        const scopes = Array.from(list.children, item => {
            const text = item.textContent.trim();
            const link = item.querySelector('a[href]');
            return (link && baseUrl(link.getAttribute('href'))) || baseUrl(text) || text;
        });
        return [...new Set(scopes.filter(Boolean))];
    }
    const text = Array.from(template.content.childNodes, scopeText).join('');
    const scopes = text
        .split(/[\r\n]+|[,;]\s+|[\s,;]+(?=[a-z][a-z\d+.-]*:\/\/)/i)
        .map(entry => entry.trim())
        .flatMap(entry => {
            const origin = baseUrl(entry);
            return origin ? [origin] : entry.split(/[,;]/).map(asset => asset.trim());
        })
        .filter(Boolean);
    return [...new Set(scopes)];
}

export function groupFindingsByScope(findings) {
    const groups = new Map();
    for (const finding of findings) {
        const scopes = findingScopes(finding.scope);
        for (const scope of scopes.length ? scopes : ['']) {
            if (!groups.has(scope)) groups.set(scope, []);
            groups.get(scope).push(finding);
        }
    }
    const scopes = [...groups.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b));
    if (groups.has('')) scopes.push('');
    return scopes.map(scope => ({scope, findings: groups.get(scope)}));
}
