/*
  At the end
  1 Audit: {name: "Audit 1", language: "en", auditType: "Web"}
*/

module.exports = function (request, app) {
  describe("Audit Suite Tests", () => {
    var userToken = "";

    var audit1Id = "";
    var audit2Id = "";

    beforeAll(async () => {
      var response = await request(app)
        .post("/api/users/token")
        .send({ username: "admin", password: "Admin123" });
      userToken = response.body.datas.token;
    });

    describe("Audit CRUD operations", () => {
      it("Get Audits (no existing audit in db)", async () => {
        var response = await request(app)
          .get("/api/audits")
          .set("Cookie", [`token=JWT ${userToken}`]);

        expect(response.status).toBe(200);
        expect(response.body.datas).toHaveLength(0);
      });

      it("Create audit with partial information", async () => {
        var audit = { name: "Audit 1" };
        var response = await request(app)
          .post("/api/audits")
          .set("Cookie", [`token=JWT ${userToken}`])
          .send(audit);

        expect(response.status).toBe(422);
      });

      it("Create audit with invalid audit type", async () => {
        var audit = {
          name: "Audit 1",
          language: "en",
          auditType: "Internal Test",
        };
        var response = await request(app)
          .post("/api/audits")
          .set("Cookie", [`token=JWT ${userToken}`])
          .send(audit);

        expect(response.status).toBe(404);
      });

      it("Create audit", async () => {
        var audit = { name: "Audit 1", language: "en", auditType: "Web" };
        var response = await request(app)
          .post("/api/audits")
          .set("Cookie", [`token=JWT ${userToken}`])
          .send(audit);

        expect(response.status).toBe(201);
        audit1Id = response.body.datas.audit._id;
      });

      it("Create second audit", async () => {
        var audit = { name: "Audit 2", language: "de", auditType: "Web" };
        var response = await request(app)
          .post("/api/audits")
          .set("Cookie", [`token=JWT ${userToken}`])
          .send(audit);

        expect(response.status).toBe(201);
        audit2Id = response.body.datas.audit._id;
      });

      it("Delete audit", async () => {
        var response = await request(app)
          .delete(`/api/audits/${audit2Id}`)
          .set("Cookie", [`token=JWT ${userToken}`]);
        expect(response.status).toBe(200);

        response = await request(app)
          .get("/api/audits")
          .set("Cookie", [`token=JWT ${userToken}`]);
        expect(response.body.datas).toHaveLength(1);
      });

      it("Update audit general info", async () => {
        var auditGeneralInfo = {
          _id: audit1Id,
          scope: ["Scope Item 1", "Scope Item 2"],
        };

        var response = await request(app)
          .put(`/api/audits/${audit1Id}/general`)
          .set("Cookie", [`token=JWT ${userToken}`])
          .send(auditGeneralInfo);

        expect(response.status).toBe(200);
      });

      it("Get audit general info", async () => {
        var response = await request(app)
          .get(`/api/audits/${audit1Id}/general`)
          .set("Cookie", [`token=JWT ${userToken}`]);

        expect(response.status).toBe(200);

        expect(response.body.datas.name).toBe("Audit 1");
        expect(response.body.datas.auditType).toBe("Web");
        expect(response.body.datas.language).toBe("en");
        expect(response.body.datas.collaborators).toHaveLength(0);
        expect(response.body.datas.reviewers).toHaveLength(0);
        expect(response.body.datas.customFields).toHaveLength(0);
        expect(response.body.datas.scope).toHaveLength(2);
        expect(response.body.datas.scope[0]).toBe("Scope Item 1");
        expect(response.body.datas.scope[1]).toBe("Scope Item 2");
      });
    });

    it("Shares local summary context with MCP and rejects inapplicable severity text", async () => {
      const mongoose = require('mongoose');
      const Settings = mongoose.model('Settings');
      const admin = await mongoose.model('User').findOne({username: 'admin'});
      const originalSettings = await Settings.getAll();
      const originalPrompt = originalSettings.ai.private.severitySummaryUserPrompt;
      const apiKey = require('node:crypto').randomUUID();
      const cookie = [`token=JWT ${userToken}`];
      const created = await request(app).post('/api/audits').set('Cookie', cookie)
        .send({name: 'Executive summary test', language: 'es', auditType: 'Web'});
      expect(created.status).toBe(201);
      const auditId = created.body.datas.audit._id;
      const path = `/api/audits/${auditId}`;
      const putGeneral = body => request(app).put(path + '/general').set('Cookie', cookie).send(body);
      const mcp = (method, params) => request(app).post('/api/mcp').set('X-API-Key', apiKey)
        .send({jsonrpc: '2.0', id: 1, method, params});
      const call = (name, args) => mcp('tools/call', {name, arguments: {auditId, ...args}});

      try {
        await Settings.updateOne({}, {
          $set: {'mcp.enabled': true, 'ai.private.severitySummaryUserPrompt': 'Custom local prompt {severityPrefix}'},
          $push: {'mcp.keys': {name: 'Summary test', key: apiKey, creator: admin._id}}
        });
        const initialized = await mcp('initialize');
        expect(initialized.body.result.instructions).toContain('get_audit_executive_summary_context');
        const tools = await mcp('tools/list');
        const highTool = tools.body.result.tools.find(tool => tool.name === 'update_audit_high_summary');
        expect(highTool.inputSchema.properties.highSummary.description).toContain('Custom local prompt {severityPrefix}');

        const finding = await request(app).post(path + '/findings').set('Cookie', cookie)
          .send({title: 'Recorded evidence', description: '<p>Finding description</p>'});
        expect(finding.status).toBe(200);
        const updated = await putGeneral({
          summary: '<p>Audit context</p>',
          executiveSummary: {overallRisk: 'Low', summary: '<p>Summary body</p>', informativeSummary: '<p>Evidence theme.</p>'}
        });
        expect(updated.status).toBe(200);

        const context = await call('get_audit_executive_summary_context');
        expect(context.body.result.isError).toBeUndefined();
        const data = JSON.parse(context.body.result.content[0].text);
        expect(data).toMatchObject({
          auditName: 'Executive summary test', locale: 'es', overallRisk: 'Low',
          auditContext: 'Audit context', currentContent: '<p>Summary body</p>',
          severitySummaries: {
            informativeSummary: {
              applicable: true, severityCount: 1,
              severityPrefix: 'Se ha detectado 1 vulnerabilidad de severidad informativa, relacionada con'
            },
            highSummary: {applicable: false, severityCount: 0, findingsDigest: ''}
          }
        });
        expect(data.severitySummaries.informativeSummary.findingsDigest).toContain('Finding description');

        const rejectedMcp = await call('update_audit_high_summary', {highSummary: '<p>Unsupported.</p>'});
        expect(rejectedMcp.body.result.isError).toBe(true);
        expect(rejectedMcp.body.result.content[0].text).toContain('requires at least one High finding');
        expect((await putGeneral({executiveSummaryPatch: {highSummary: '<p>Unsupported.</p>'}})).status).toBe(422);
        expect((await putGeneral({executiveSummary: {highSummary: '<p>Unsupported.</p>'}})).status).toBe(422);
        expect((await call('update_audit_informative_summary', {informativeSummary: '<p>Updated theme.</p>'})).body.result.isError)
          .toBeUndefined();

        const stored = await request(app).get(path + '/general').set('Cookie', cookie);
        expect(stored.body.datas.executiveSummary).toMatchObject({
          summary: '<p>Summary body</p>', informativeSummary: '<p>Updated theme.</p>'
        });
        expect(stored.body.datas.executiveSummary.highSummary).toBeFalsy();
      } finally {
        await Settings.updateOne({}, {
          $set: {'mcp.enabled': originalSettings.mcp.enabled, 'ai.private.severitySummaryUserPrompt': originalPrompt},
          $pull: {'mcp.keys': {key: apiKey}}
        });
        await request(app).delete(path).set('Cookie', cookie);
      }
    });
  });
};
