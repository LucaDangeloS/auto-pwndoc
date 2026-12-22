# REST API

AutoPwnDoc exposes interactive Swagger documentation at `/api-docs`. Its URL is also displayed in **Settings → API**, where administrators can open or copy it.

The machine-readable Swagger 2.0 document is available at `/api-docs/swagger.json`. It is generated from the registered backend routes with:

```bash
cd backend
npm run swagger-autogen
```

## Authentication

Every new REST API key is owned by the signed-in user who created it, and the owner is displayed beside the key in Settings. Requests use that user's current role and additional permissions. Legacy keys without an owner are rejected; revoke and recreate an unassigned key before using it again.

MCP keys follow the same rule: several MCP keys can coexist, each created in **Settings → MCP** by a signed-in user, and MCP tools then execute with the identity and permissions of the key's creator. Each key is shown once on creation and can be revoked on its own.

An administrator viewing an unassigned legacy REST or MCP key in Settings can use **Assign to me** to preserve the existing secret while binding it to their user. Claiming a legacy REST key also repairs audits previously created with that key's internal record ID as their invalid owner. This recovery is only available while the key is unassigned; owned keys cannot be transferred by this action.

Use a signed-in browser session or create an API key in **Settings → API** and send it in the `X-API-Key` request header. `Authorization: Bearer <key>` is also accepted. New keys act as the user who created them, so audits created through a key remain editable by that user. Store keys securely and revoke them when they are no longer needed.

## Repairing an orphaned audit

An administrator with `audits:update-all` can assign a valid enabled user as the owner of an existing audit:

```http
PUT /api/audits/{auditId}/owner
Content-Type: application/json

{"username":"luca"}
```

`userId` can be supplied instead of `username`. New audit creation refuses to save an audit unless its authenticated owner is a valid enabled user.

## Taxonomy-aware finding updates

Use `GET /api/data/vulnerability-taxonomy/hierarchy` before creating or updating a finding taxonomy. It returns the approved type → category → subcategory → code hierarchy in its configured order. Finding `taxonomies` values must match an existing path exactly; the API rejects invented values. API keys can read the hierarchy and assign approved paths, but cannot modify taxonomy definitions.

## Response format

Most JSON endpoints use this envelope:

```json
{
  "status": "success",
  "datas": {}
}
```

Errors use `status: "error"` and include the message in `datas`. Download endpoints return their file directly. The MCP endpoint is a separate JSON-RPC service at `/api/mcp`; its connection details are documented in **Settings → MCP**. MCP clients should call `list_taxonomies` before setting finding taxonomies.

### MCP field updates

For a single field, use a focused tool such as `update_finding_remediation` with `auditId`, `findingId`, and `remediation`. Read the field description in `tools/list` for its configured generation prompts. Use `update_finding` or `update_audit_general` for bulk edits. Focused audit summary tools update one summary without replacing the other summaries or the overall risk.

Before drafting an executive summary, call `get_audit_executive_summary_context` with the audit ID. Use the audit language, selected risk, existing summary and findings digest with the focused tool's configured prompts. For a severity summary, use its own findings digest and continue the returned sentence prefix. Draft severity summaries only for fields marked `applicable: true`.

The same context is available through `GET /api/audits/{auditId}/executive-summary-context`. The general audit update endpoint returns HTTP 422 when an update adds severity summary text for a band with zero findings. Clients can send an empty string to clear a summary.

### CVSS and affected assets

`get_audit` returns `defaultCvssVersion`. MCP exposes the corresponding focused CVSS tool and field in `tools/list`. After a settings change, refresh the tool list. Updates and library applications preserve any existing vector for the other version.

Use `update_finding_scope`, or include `scope` in a finding create or update. Provide one affected asset per newline, paragraph, or HTML list item. Inline marks and links are supported. The editor and report render the entries as bullets, so send each asset without a literal list marker.

### Attaching images to findings

Call `upload_finding_image` after the finding exists. Read the file in your MCP client and base64-encode its bytes. Send a `data:image/png;base64,` or `data:image/jpeg;base64,` prefix followed by the encoded bytes, with no line breaks. The decoded limit is 8 MiB.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "upload_finding_image",
    "arguments": {
      "auditId": "<audit ID>",
      "findingId": "<finding ID>",
      "field": "poc",
      "name": "evidence.png",
      "caption": "Observed response",
      "dataUrl": "data:image/png;base64,<encoded PNG bytes>"
    }
  }
}
```

The tool returns `imageId`, `field`, and `caption`. It appends to the selected field and reuses an existing attachment if you repeat the same upload with the same caption. Supported fields are `description`, `observation`, `poc`, `remediation`, and `retestEvidence`. If you omit the caption, it defaults to the file name without its extension.

The image appears in the finding editor. For DOCX output, the report template needs image placeholders for the selected field. [DOCX template syntax](docxtemplate.md#html-values-from-text-editors)

REST clients can send `field`, `name`, `caption`, and `dataUrl` to `POST /api/audits/{auditId}/findings/{findingId}/images`. The caller needs finding edit and image creation permissions.
