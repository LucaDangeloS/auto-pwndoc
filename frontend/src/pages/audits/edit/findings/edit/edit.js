import { markRaw, nextTick } from 'vue';
import { Notify, Dialog } from 'quasar';

import BasicEditor from 'components/editor';
import Breadcrumb from 'components/breadcrumb';
import CvssCalculatorUnified from 'components/cvss-calculator-unified';
import TextareaArray from 'components/textarea-array';
import SimilarVulnModal from 'components/similar-vuln-modal';
import TemplateHint from 'components/template-hint';
import AiActionBtn from 'components/ai-action-btn';
import TaxonomyPicker from 'components/taxonomy-picker';
import CommentsPanel from 'components/comments-panel';
import DraftDiff from 'components/draft-diff';
import AiAnonymizationReview from 'components/ai-anonymization-review';

import AuditService from '@/services/audit';
import DataService from '@/services/data';
import DraftRecoveryService from '@/services/draftRecovery';
import UserService from '@/services/user';
import { connectFindingDraft, scalarFields } from '@/services/finding-collaboration';
import VulnService from '@/services/vulnerability';
import AiService from '@/services/ai';
import Utils from '@/services/utils';
import {
    isEmbeddingEnabled,
    isVisionEnabled,
    aiDisabledReason,
    notifyError,
    notifySuccess,
    notifyWarning,
    isAbortError
} from '@/services/ai-helpers';

import { $t } from '@/boot/i18n';

export default {
  props: {
    audit: Object,
    frontEndAuditState: Number,
    parentState: String,
    parentApprovals: Array,
  },
  data: () => {
    return {
      finding: {
        title: '',
        taxonomies: [],
        description: '',
        observation: '',
        references: [],
        status: 1,
          poc: '',
        retestEvidence: '',
        retestStatus: 'unknown',
        scope: '',
        cvssv3: '',
        cvssv4: '',
        remediationComplexity: null,
        priority: null,
        remediation: '',
      },
      showComments: false,
      // Local draft recovery banner state
      draftRecovery: { available: false, savedAt: null, data: null },
      // Draft diff dialog (current server snapshot vs. stored draft)
      showDraftDiff: false,
      selectedTab: 'definition',
      loading: true,
      draftSession: null,
      draftReady: false,
      draftStatus: 'connecting',
      readyToSave: false,
      saving: false,
      deleting: false,
      AUDIT_VIEW_STATE: Utils.AUDIT_VIEW_STATE,
      similarVulnModalOpen: false,
      similarVulnResults: [],
      similarVulnLoading: false,
      similarVulnError: '',
      similarVulnIsProofMode: false,
      proofVisionSummary: '',
      proofImageDescriptions: [],
      proofOverwriteFilledFields: true,
      proofCompletionSteps: {
        analyze: 'pending',
        generate: 'pending',
        search: 'pending',
      },
      cvssCalculatorKey: 0,
      _similarController: null,
      // "Review anonymized input before sending" popup state for the
      // complete-from-proof flow (mirrors the per-field review in editor.vue).
      proofAnonReview: {
        open: false,
        fields: {},
        resolve: null,
      },
    };
  },

  components: {
    BasicEditor,
    Breadcrumb,
    CvssCalculatorUnified,
    TextareaArray,
    SimilarVulnModal,
    TemplateHint,
    AiActionBtn,
    TaxonomyPicker,
    CommentsPanel,
    DraftDiff,
    AiAnonymizationReview,
  },

  watch: {
    draftProperties: {
      flush: 'sync',
      handler(fields) {
        if (!this._applyingDraft && this.draftReady && this.frontEndAuditState === this.AUDIT_VIEW_STATE.EDIT) {
          this.draftSession?.syncFields(fields);
        }
      },
    },
  },

  mounted() {
    this.auditId = this.$route.params.auditId;
    this.findingId = this.$route.params.findingId;

    this._fetchFindingData();

    DraftRecoveryService.purgeOld();

    this.$socket.emit('menu', {
      menu: 'editFinding',
      finding: this.findingId,
      room: this.auditId,
    });

    document.addEventListener('keydown', this._listener, false);
  },

  beforeUnmount() {
    this._disposing = true;
    document.removeEventListener('keydown', this._listener, false);
    this._abortAllAi();
  },

  unmounted() {
    this.draftSession?.destroy();
  },

  computed: {
    localAudit() {
      return this.audit || {};
    },

    draftProperties() {
      return Object.fromEntries(scalarFields.map(field => [field, this.finding[field]]));
    },
    auditScopeItems() {
      const scope = this.localAudit?.scope || this.audit?.scope || [];
      return (Array.isArray(scope) ? scope : []).filter(item => typeof item === 'string' && item.trim()).map(item => item.trim());
    },
    aiSimilarReady() {
      return isEmbeddingEnabled(this.$settings);
    },
    aiVisionReady() {
      return isVisionEnabled(this.$settings);
    },
    aiSimilarDisabledReason() {
      return aiDisabledReason(this.$settings, 'embedding');
    },
    aiVisionDisabledReason() {
      return aiDisabledReason(this.$settings, 'vision');
    },
    // Proof completion generates description/remediation through the same
    // per-field anonymization pipeline; when the "review before send" setting
    // is on and any of those fields anonymizes its input, pause for review.
    proofAnonReviewNeeded() {
      const ai = this.$settings && this.$settings.ai;
      if (!ai || !ai.anonymizeReviewBeforeSend) return false;
      const anonymized = Array.isArray(ai.anonymizedFields) ? ai.anonymizedFields : [];
      return ['description', 'remediation', 'poc'].some(f => anonymized.includes(f));
    },
    statusOptions() {
      return Utils.FINDING_STATUS.map((e) => ({
        value: e.value,
        label: this.$t(e.labelKey),
        icon: e.icon,
        color: e.color,
      }));
    },
    currentStatusMeta() {
      return Utils.getFindingStatusMeta(this.finding.status);
    },
    findingCommentCount() {
      const comments = (this.localAudit && this.localAudit.comments) || [];
      return comments.filter(c => String(c.findingId) === String(this.findingId) && !c.resolved).length;
    },
    commentFieldOptions() {
      const opts = [
        { value: 'title', label: this.$t('title') },
        { value: 'description', label: this.$t('fieldDescription') },
        { value: 'observation', label: this.$t('fieldObservation') },
        { value: 'poc', label: this.$t('fieldPoc') },
        { value: 'remediation', label: this.$t('fieldRemediation') },
      ];
      if (this.localAudit && this.localAudit.isRetest)
        opts.push({ value: 'retestEvidence', label: this.$t('fieldRetestEvidence') });
      opts.push({ value: 'general', label: this.$t('general') });
      return opts;
    },
    // Current server-side snapshot the draft would overwrite; feeds the diff dialog.
    draftDiffCurrent() {
      return this._draftSnapshot();
    },
  },

  methods: {
    findingAiContext(auditOverride = null) {
      const audit = auditOverride || this.audit || this.localAudit || {};
      return {
        findingTitle: this.finding.title,
        findingDescription: this.finding.description,
        findingPoc: this.finding.poc,
        findingReferences: this.finding.references || [],
        auditContext: audit.summary || '',
        auditName: audit.name || '',
        locale: audit.language || '',
      };
    },

    _listener(e) {
      if (
        (window.navigator.platform.match('Mac') ? e.metaKey : e.ctrlKey) &&
        e.keyCode == 83
      ) {
        e.preventDefault();
        if (
          this.frontEndAuditState === this.AUDIT_VIEW_STATE.EDIT &&
          this.$route.name === 'editFinding'
        ) {
          this.updateFinding();
        }
      }
    },

    async _fetchFindingData() {
      try {
        const [saved, draft] = await Promise.all([
          AuditService.getFinding(this.auditId, this.findingId),
          AuditService.getFindingDraft(this.auditId, this.findingId)
        ]);
        if (this._disposing) return;
        this.finding = {...saved.data.datas, ...draft.data.datas};
        const session = await connectFindingDraft(this.auditId, this.findingId, UserService.user.id, {
          onFields: fields => {
            this._applyingDraft = true;
            Object.assign(this.finding, fields);
            this._applyingDraft = false;
          },
          onReady: () => { this.draftReady = true; },
          onStatus: (status, ready) => {
            this.draftStatus = status;
            this.readyToSave = ready;
          }
        });
        if (this._disposing) {
          session.destroy();
          return;
        }
        this.draftSession = markRaw(session);
        this._checkDraft();
      } catch (err) {
        this.draftStatus = 'disconnected';
        if (err.response?.status === 404) this.redirectToAvailableFinding();
        else notifyError(err, 'msg.errorOccurred');
      } finally {
        this.loading = false;
      }
    },

    addAuditScopeToAffectedAssets() {
      const editor = this.$refs.basiceditor_scope?.editor;
      if (!editor || !editor.isEditable || !this.auditScopeItems.length) return;
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'bulletList',
        content: this.auditScopeItems.map(item => ({
          type: 'listItem',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: item }] }],
        })),
      });
    },


    async updateFinding() {
      if (!this.readyToSave || this.saving || this.frontEndAuditState !== this.AUDIT_VIEW_STATE.EDIT) return;
      this.saving = true;
      try {
        await AuditService.saveFindingDraft(this.auditId, this.findingId);
        notifySuccess('msg.findingUpdateOk');
      } catch (err) {
        notifyError(err, 'msg.errorOccurred');
      } finally {
        this.saving = false;
      }
    },

    _draftSnapshot() {
      return {
        title: this.finding.title,
        references: this.finding.references,
        cvssv3: this.finding.cvssv3,
        cvssv4: this.finding.cvssv4,
        priority: this.finding.priority,
        remediationComplexity: this.finding.remediationComplexity,
        status: this.finding.status,
        retestStatus: this.finding.retestStatus,
        scope: this.finding.scope,
        taxonomies: this.finding.taxonomies,
      };
    },

    _clearDraft() {
      DraftRecoveryService.clear('finding', this.findingId);
      this.draftRecovery = { available: false, savedAt: null, data: null };
    },

    // After load, offer recovery if a stored draft differs from the server copy.
    async _checkDraft() {
      if (!this.findingId) return;
      const draft = await DraftRecoveryService.load('finding', this.findingId);
      if (!draft || !draft.data) return;
      const current = this._draftSnapshot();
      if (this.$_.isEqual(draft.data, current)) {
        // Draft matches what was saved server-side; nothing to recover
        DraftRecoveryService.clear('finding', this.findingId);
        return;
      }
      this.draftRecovery = { available: true, savedAt: draft.savedAt, data: draft.data };
    },

    async restoreDraft() {
      if (!this.draftRecovery.data || !this.draftReady) return;
      const {scope, ...fields} = this.draftRecovery.data;
      try {
        if (typeof scope === 'string') {
          await AuditService.updateFindingDraft(this.auditId, this.findingId, {scope});
        }
        Object.assign(this.finding, fields);
        this._clearDraft();
      } catch (err) {
        notifyError(err, 'msg.errorOccurred');
      }
    },

    discardDraft() {
      this._clearDraft();
    },

    formatDraftDate(ts) {
      if (!ts) return '';
      const d = new Date(ts);
      return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    },

    backupFinding() {
      AuditService.getFindingDraft(this.auditId, this.findingId)
        .then(({data}) => VulnService.backupFinding(this.localAudit.language, {...this.finding, ...data.datas}))
        .then((data) => {
          Notify.create({
            message: data.data.datas,
            color: 'positive',
            textColor: 'white',
            position: 'top-right',
          });
        })
        .catch((err) => {
          Notify.create({
            message: err.response.data.datas,
            color: 'negative',
            textColor: 'white',
            position: 'top-right',
          });
        });
    },

    deleteFinding() {
      Dialog.create({
        title: $t('msg.deleteFindingConfirm'),
        message: $t('msg.deleteFindingNotice'),
        ok: { label: $t('btn.confirm'), color: 'negative' },
        cancel: { label: $t('btn.cancel'), color: 'white' },
      }).onOk(() => {
        const generalPath = `/audits/${this.auditId}/general`;
        const findings = (this.audit && this.audit.findings) || [];
        const currentIndex = findings.findIndex(e => e._id === this.findingId);
        let fallbackFinding = null;

        if (currentIndex !== -1) {
          fallbackFinding = findings[currentIndex + 1] || findings[currentIndex - 1] || null;
        } else {
          fallbackFinding = findings.find(e => e._id !== this.findingId) || null;
        }

        const nextPath = fallbackFinding ? `/audits/${this.auditId}/findings/${fallbackFinding._id}` : generalPath;
        this.deleting = true;
        AuditService.deleteFinding(this.auditId, this.findingId)
          .then(() => {
            Notify.create({
              message: $t('msg.findingDeleteOk'),
              color: 'positive',
              textColor: 'white',
              position: 'top-right',
            });
            this.$router.push(nextPath).catch(() => {
              if (nextPath !== generalPath) this.$router.push(generalPath);
            });
          })
          .catch((err) => {
            this.deleting = false;
            Notify.create({
              message: err.response.data.datas,
              color: 'negative',
              textColor: 'white',
              position: 'top-right',
            });
          });
      });
    },

    redirectToAvailableFinding() {
      const generalPath = `/audits/${this.auditId}/general`;
      const findings = (this.audit && this.audit.findings) || [];
      const fallbackFinding = findings.find(e => e._id !== this.findingId) || null;
      const nextPath = fallbackFinding ? `/audits/${this.auditId}/findings/${fallbackFinding._id}` : generalPath;

      this.$router.push(nextPath).catch(() => {
        if (nextPath !== generalPath) this.$router.push(generalPath);
      });
    },

    _abortAllAi() {
      if (this._similarController) {
        try { this._similarController.abort(); } catch (_) { /* noop */ }
        this._similarController = null;
      }
      // Close a pending anonymization review popup as a rejection so the
      // awaiting flow settles.
      if (this.proofAnonReview.resolve) this.onProofAnonReviewReject();
      this.similarVulnLoading = false;
      this._resetProofCompletionSteps();
    },

    cancelSimilarSearch() {
      this._abortAllAi();
      this.similarVulnModalOpen = false;
    },

    onSimilarModalClose() {
      this._abortAllAi();
    },

    searchSimilarVulns() {
      if (!this.aiSimilarReady) {
        notifyWarning('aiDisabledReasonEmbedding');
        return;
      }
      if (!this.finding.title) {
        notifyWarning('similarVulnNeedTitle');
        return;
      }
      Utils.syncEditors(this.$refs);
      const locale = this.localAudit.language || 'en';
      const query = [
        this.finding.title,
        this.finding.description
          ? this.finding.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
          : '',
      ].filter(Boolean).join('\n').slice(0, 500);
      this.similarVulnResults = [];
      this.similarVulnError = '';
      this.similarVulnLoading = true;
      this.similarVulnIsProofMode = false;
      this.proofVisionSummary = '';
      this.proofImageDescriptions = [];
      this._abortAllAi();
      this.similarVulnLoading = true;
      this.similarVulnModalOpen = true;
      this._similarController = new AbortController();
      AiService.searchSimilar(query, locale, this._similarController.signal)
        .then((data) => {
          this.similarVulnResults = data.data.datas || [];
        })
        .catch((err) => {
          if (isAbortError(err)) return;
          this.similarVulnError = err.response?.data?.datas || $t('aiError');
        })
        .finally(() => {
          this.similarVulnLoading = false;
          this._similarController = null;
        });
    },

    async applySimilarVuln(payload) {
      // payload: { result, fields: ['description', ...] }
      const result = payload && payload.result ? payload.result : payload;
      const fields = (payload && Array.isArray(payload.fields)) ? payload.fields : [
        'title', 'description', 'observation', 'remediation', 'references', 'cvssv3', 'cvssv4', 'poc'
      ];
      const cvssVersion = result?.defaultCvssVersion || this.$settings?.report?.public?.defaultCvssVersion;
      const inactiveCvssField = cvssVersion === '4.0' ? 'cvssv3' : 'cvssv4';
      const allowedFields = fields.filter(field => field !== inactiveCvssField &&
        (!this.similarVulnIsProofMode || field !== 'observation'));
      const selected = allowedFields.filter(field => result[field] !== undefined);
      const rich = Object.fromEntries(selected.filter(field => !scalarFields.includes(field)).map(field => [field, result[field]]));
      try {
        if (Object.keys(rich).length) {
          await AuditService.updateFindingDraft(this.auditId, this.findingId, rich);
          for (const [field, value] of Object.entries(rich)) {
            if (!this.$refs[`basiceditor_${field}`]) this.finding[field] = value;
          }
        }
        for (const field of selected.filter(field => scalarFields.includes(field))) this.finding[field] = result[field];
        if (selected.includes('cvssv3') || selected.includes('cvssv4')) this.cvssCalculatorKey += 1;
        notifySuccess('similarVulnApplied');
      } catch (err) {
        notifyError(err, 'msg.errorOccurred');
      }
    },

    _resetProofCompletionSteps() {
      const steps = {
        analyze: 'pending',
        generate: 'pending',
        search: 'pending',
      };
      // The anonymization pass runs server-side inside the proof analysis
      // request; show it as its own step only when it is configured.
      if (this.$settings?.ai?.visionAnonymizationEnabled) {
        steps.anonymize = 'pending';
      }
      // User review of the anonymized generation input happens between the
      // analysis and generation steps.
      if (this.proofAnonReviewNeeded) {
        steps.review = 'pending';
      }
      this.proofCompletionSteps = steps;
    },

    _setProofCompletionStep(step, status) {
      this.proofCompletionSteps = {
        ...this.proofCompletionSteps,
        [step]: status,
      };
    },

    async searchSimilarFromProofs() {
      if (!this.aiVisionReady) {
        notifyWarning('aiDisabledReasonVision');
        return;
      }
      Utils.syncEditors(this.$refs);
      const locale = this.localAudit.language || 'en';
      if (!this.finding.poc || !this.finding.poc.trim()) {
        notifyWarning('proofSearchNeedContent');
        return;
      }
      this.similarVulnResults = [];
      this.similarVulnError = '';
      this.similarVulnLoading = true;
      this.similarVulnIsProofMode = true;
      this.proofVisionSummary = '';
      this.proofImageDescriptions = [];
      this._resetProofCompletionSteps();
      this._abortAllAi();
      this.similarVulnLoading = true;
      this.similarVulnIsProofMode = true;
      this.similarVulnModalOpen = true;
      this._similarController = new AbortController();
      const payloadBase = {
        pocHtml: this.finding.poc,
        locale,
        findingTitle: this.finding.title || '',
        findingDescription: this.finding.description || '',
        findingObservation: this.finding.observation || '',
        findingScope: this.finding.scope || '',
        findingRemediation: this.finding.remediation || '',
        findingReferences: this.finding.references || [],
        findingCvssv3: this.finding.cvssv3 || '',
        findingCvssv4: this.finding.cvssv4 || '',
        findingPoc: this.finding.poc || '',
        auditContext: (this.localAudit && this.localAudit.summary) || (this.audit && this.audit.summary) || '',
        overwriteFilledFields: this.proofOverwriteFilledFields,
      };

      try {
        this._setProofCompletionStep('analyze', 'active');
        const analysisResponse = await AiService.analyzeProofEvidence({ pocHtml: payloadBase.pocHtml }, this._similarController.signal);
        const analysis = analysisResponse.data.datas || {};
        this.proofVisionSummary = analysis.visionSummary || '';
        this.proofImageDescriptions = analysis.imageDescriptions || [];
        this._setProofCompletionStep('analyze', 'done');
        if ('anonymize' in this.proofCompletionSteps) {
          this._setProofCompletionStep('anonymize', 'done');
        }

        // "Review anonymized input before sending": preview the anonymized
        // generation context, let the user confirm/edit/reject it, and send
        // the approved values so generation uses exactly what was reviewed.
        let approvedAnonymization = null;
        let approvedVisionSummary = this.proofVisionSummary;
        if (this.proofAnonReviewNeeded) {
          this._setProofCompletionStep('review', 'active');
          const previewResponse = await AiService.anonymizePreview({
            proofCompletion: true,
            context: payloadBase,
          }, this._similarController.signal);
          const anon = previewResponse.data.datas || {};
          if (anon.anonymized) {
            const approved = await new Promise((resolve) => {
              this.proofAnonReview = {
                open: true,
                fields: { ...(anon.fields || {}), visionSummary: this.proofVisionSummary },
                resolve,
              };
            });
            if (!approved) {
              // User rejected — nothing is sent to the generation model.
              this._setProofCompletionStep('review', 'pending');
              this.similarVulnModalOpen = false;
              notifyWarning('aiAnonReviewCancelled');
              return;
            }
            // The flow may have been cancelled while the popup was open.
            if (!this._similarController || this._similarController.signal.aborted) return;
            approvedAnonymization = approved;
            if (typeof approved.visionSummary === 'string') {
              approvedVisionSummary = approved.visionSummary;
            }
          }
          this._setProofCompletionStep('review', 'done');
        }

        this._setProofCompletionStep('generate', 'active');
        const completionResponse = await AiService.completeProofFields({
          ...payloadBase,
          visionSummary: approvedVisionSummary,
          ...(approvedAnonymization
            ? { anonymizationReviewed: true, approvedAnonymization }
            : {}),
        }, this._similarController.signal);
        const completion = completionResponse.data.datas || {};
        const generated = completion.generatedResult ? [completion.generatedResult] : [];
        this._setProofCompletionStep('generate', 'done');

        this._setProofCompletionStep('search', 'active');
        const searchResponse = await AiService.searchProofSimilar({
          locale,
          findingTitle: payloadBase.findingTitle,
          findingDescription: payloadBase.findingDescription,
          findingRemediation: payloadBase.findingRemediation,
          findingPoc: payloadBase.findingPoc,
          visionSummary: this.proofVisionSummary,
        }, this._similarController.signal);
        const search = searchResponse.data.datas || {};
        this._setProofCompletionStep('search', 'done');

        this.similarVulnResults = generated.concat(search.similarResults || []);
        if (this.similarVulnResults.length > 0) {
          nextTick(() => this.onProofResultSelected(this.similarVulnResults[0]));
        }
      } catch (err) {
        if (isAbortError(err)) return;
        this.similarVulnError = err.response?.data?.datas || $t('aiError');
      } finally {
        this.similarVulnLoading = false;
        this._similarController = null;
      }
    },

    onProofResultSelected(result) {
      if (!this.similarVulnIsProofMode || !result) return;
    },

    onProofAnonReviewSend(approvedFields) {
      const resolve = this.proofAnonReview.resolve;
      this.proofAnonReview = { open: false, fields: {}, resolve: null };
      if (resolve) resolve(approvedFields);
    },

    onProofAnonReviewReject() {
      const resolve = this.proofAnonReview.resolve;
      this.proofAnonReview = { open: false, fields: {}, resolve: null };
      if (resolve) resolve(null);
    },
  },
};
