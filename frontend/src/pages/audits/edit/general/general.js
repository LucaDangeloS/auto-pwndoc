import { nextTick } from 'vue';
import { Notify, Dialog } from 'quasar';

import Breadcrumb from 'components/breadcrumb';
import TextareaArray from 'components/textarea-array'
import CustomFields from 'components/custom-fields'
import TemplateHint from 'components/template-hint'

import AuditService from '@/services/audit';
import CompanyService from '@/services/company';
import CollabService from '@/services/collaborator';
import ReviewerService from '@/services/reviewer';
import TemplateService from '@/services/template';
import DataService from '@/services/data';
import Utils from '@/services/utils';
import UserService from '@/services/user';
import { rankSearchResults } from '@/services/search-ranking';
import { applyPublishedFields, changedAuditFields } from '@/services/live-audit-fields';

import { $t } from '@/boot/i18n'

export default {
    props: {
        parentAudit: Object,
        frontEndAuditState: Number,
        parentState: String,
        parentApprovals: Array

    },
    data: () => {
        return {
            // Set audit ID
            auditId: null,
            // Current editing audit object
            audit: {
                creator: {},
                name: "",
                appName: "",
                auditType: "",
                company: {},
                collaborators: [],
                reviewers: [],
                date: "",
                date_start: "",
                date_end: "",
                summary: "",
                retestSummary: "",
                scope: [],
                language: "",
                template: "",
                customFields: [],
                finished: false,
                finishedAt: null,
                isRetest: false
            },
            auditOrig: {},
            // List of existing Collaborators
            collaborators: [],
            // List of existing reviewers
            reviewers: [],
            // List of existing Companies
            companies: [],
            // List of filtered companies
            selectCompanies: [],
            // List of existing Templates
            templates: [],
            // List of existing Languages
            languages: [],
            // List of existing audit types
            auditTypes: [],
            // List of CustomFields
            customFields: [],
            // Custom section definitions, used to name sections lost on an audit type change
            customSections: [],
            finishing: false,
            canFinish: UserService.isAllowed('audits:update'),
            AUDIT_VIEW_STATE: Utils.AUDIT_VIEW_STATE
        }
    },

    components: {
        Breadcrumb,
        TextareaArray,
        CustomFields,
        TemplateHint
    },

    computed: {
        isWstgAudit() {
            const type = this.auditTypes.find(type => type.name === this.audit.auditType);
            return /wstg/i.test(this.audit.auditType) || Boolean(type?.sections?.some(section => /wstg/i.test(section)));
        },

        auditFindings: function() {
            return Array.isArray(this.parentAudit?.findings) ? this.parentAudit.findings : []
        },

        severityStats: function() {
            const stats = this.severityLevels.map(level => ({...level, count: 0, percent: 0}))

            this.auditFindings.forEach(finding => {
                const severity = this.getFindingSeverity(finding)
                const match = stats.find(level => level.key === severity) || stats.find(level => level.key === 'Informative')
                if (match) match.count += 1
            })

            const total = stats.reduce((sum, level) => sum + level.count, 0)
            return stats.map(level => ({
                ...level,
                percent: total > 0 ? level.count / total : 0
            }))
        },

        severityTotal: function() {
            return this.severityStats.reduce((sum, level) => sum + level.count, 0)
        },

        severityLevels: function() {
            const colors = this.$settings?.report?.public?.cvssColors || {}
            return [
                { key: 'Critical', label: this.$t('critical'), color: colors.criticalColor || '#212121' },
                { key: 'High', label: this.$t('high'), color: colors.highColor || '#fe0000' },
                { key: 'Medium', label: this.$t('medium'), color: colors.mediumColor || '#f9a009' },
                { key: 'Low', label: this.$t('low'), color: colors.lowColor || '#008000' },
                { key: 'Informative', label: this.$t('informative'), color: colors.noneColor || '#4a86e8' }
            ]
        },

        templateOptions: function() {
            const templates = Array.isArray(this.templates) ? [...this.templates] : []
            const templateId = this.templateId(this.audit?.template)
            if (templateId && !templates.some(template => template._id === templateId)) {
                templates.push({_id: templateId, name: this.$t('missingTemplate'), ext: ''})
            }
            return templates
        }
    },

    watch: {
        parentAudit: {
            immediate: true,
            handler(audit) {
                if (!audit?._id) return;
                const initial = !this.auditOrig.creator;
                const published = Object.fromEntries(Object.keys(this.audit).map(field => [field, audit[field]]));
                for (const field of ['date', 'date_start', 'date_end', 'finishedAt']) {
                    published[field] ??= null;
                }
                published.scope = (audit.scope || []).map(item => item.name);
                published.template = this.templateId(audit.template);
                published.customFields = (audit.customFields || []).map(field => ({
                    ...field,
                    customField: field.customField?._id || field.customField,
                }));
                this.auditOrig = applyPublishedFields(this.audit, this.auditOrig, published);
                if (initial) {
                    this.getCollaborators();
                    this.getReviewers();
                    this.getCompanies();
                }
            },
        },
    },

    mounted: function() {
        this.auditId = this.$route.params.auditId;
        DataService.getCustomFields()
            .then(({data}) => { this.customFields = data.datas })
            .catch(console.error);
        this.getTemplates();
        this.getLanguages();
        this.getAuditTypes();
        this.getCustomSections();

        this.$socket.emit('menu', {menu: 'general', room: this.auditId});

        // save on ctrl+s
        // var lastSave = 0;
        document.addEventListener('keydown', this._listener, false)
    },

    beforeUnmount: function() {
        document.removeEventListener('keydown', this._listener, false)
    },

    beforeRouteLeave (to, from , next) {
        Utils.syncEditors(this.$refs)
        if (this.$_.isEqual(this.audit, this.auditOrig))
            next();
        else {
            Dialog.create({
                title: $t('msg.thereAreUnsavedChanges'),
                message: $t('msg.doYouWantToLeave'),
                ok: {label: $t('btn.confirm'), color: 'negative'},
                cancel: {label: $t('btn.cancel'), color: 'white'}
            })
            .onOk(() => next())
        }
    },
    methods: {
        _listener: function(e) {
            if ((window.navigator.platform.match("Mac") ? e.metaKey : e.ctrlKey) && e.keyCode == 83) {
                e.preventDefault();
                // Only trigger save if we're in the general audit context
                if (this.frontEndAuditState === this.AUDIT_VIEW_STATE.EDIT && 
                    this.$route.name === 'general')
                    this.updateAuditGeneral();
            }
        },

        // Finishing compiles the saved audit into the archive, so unsaved edits must be saved first.
        toggleFinished: function() {
            Utils.syncEditors(this.$refs)
            if (!this.audit.finished && !this.$_.isEqual(this.audit, this.auditOrig)) {
                Notify.create({message: $t('auditSaveBeforeFinish'), color: 'warning', textColor: 'dark', position: 'top-right'})
                return
            }
            this.finishing = true
            AuditService.setAuditFinished(this.auditId, !this.audit.finished)
            .then((data) => {
                var result = data.data.datas
                this.audit.finished = result.finished
                this.audit.finishedAt = result.finishedAt
                this.auditOrig.finished = result.finished
                this.auditOrig.finishedAt = result.finishedAt
                var message = !result.finished ? 'auditReopenedMsg' : result.archived ? 'auditFinishedArchiveMsg' : 'auditFinishedNoTemplate'
                Notify.create({message: $t(message), color: result.finished && !result.archived ? 'warning' : 'positive',
                    textColor: result.finished && !result.archived ? 'dark' : 'white', position: 'top-right'})
            })
            .catch((err) => {
                Notify.create({message: err.response?.data?.datas || err.message, color: 'negative', textColor: 'white', position: 'top-right'})
            })
            .finally(() => {
                this.finishing = false
            })
        },

        templateId: function(template) {
            if (!template) return "";
            return typeof template === 'object' ? template._id || "" : template;
        },

        // Save Audit
        updateAuditGeneral: function() {
            Utils.syncEditors(this.$refs)
            nextTick(() => {
                if (this.$refs.customfields && this.$refs.customfields.requiredFieldsEmpty()) {
                    Notify.create({
                        message: $t('msg.fieldRequired'),
                        color: 'negative',
                        textColor:'white',
                        position: 'top-right'
                    })
                    return
                }
                const changes = changedAuditFields(this.audit, this.auditOrig);
                if (!Object.keys(changes).length) return;
                AuditService.updateAuditGeneral(this.auditId, changes)
                .then(() => {
                    Object.assign(this.auditOrig, changes);
                    Notify.create({
                        message: $t('msg.auditUpdateOk'),
                        color: 'positive',
                        textColor:'white',
                        position: 'top-right'
                    })
                })
                .catch((err) => {
                    Notify.create({
                        message: err.response.data.datas,
                        color: 'negative',
                        textColor:'white',
                        position: 'top-right'
                    })
                })
            }).catch((err) => {
                console.error('Error in updateAuditGeneral nextTick:', err);
            })
        },

        // Get Companies list
        getCompanies: function() {
            CompanyService.getCompanies()
            .then((data) => {
                this.companies = data.data.datas;
            })
            .catch((err) => {
                console.log(err)
            })
        },

        // Get Collaborators list
        getCollaborators: function() {
            CollabService.getCollabs()
            .then((data) => {
                var creatorId = ""
                if (this.audit.creator)
                    creatorId = this.audit.creator._id
                this.collaborators = data.data.datas.filter(e => e._id !== creatorId)
            })
            .catch((err) => {
                console.log(err)
            })
        },

        // Get Reviewers list
        getReviewers: function() {
            ReviewerService.getReviewers()
            .then((data) => {
                var creatorId = ""
                if (this.audit.creator)
                    creatorId = this.audit.creator._id
                this.reviewers = data.data.datas.filter(e => e._id !== creatorId)
            })
            .catch((err) => {
                console.log(err)
            })
        },

        // Get Templates list
        getTemplates: function() {
            TemplateService.getTemplates()
            .then((data) => {
                this.templates = data.data.datas;
            })
            .catch((err) => {
                console.log(err)
            })
        },

        // Get Languages list
        getLanguages: function() {
            DataService.getLanguages()
            .then((data) => {
                this.languages = data.data.datas;
            })
            .catch((err) => {
                console.log(err)
            })
        },

        // Get Audit types
        getAuditTypes: function() {
            DataService.getAuditTypes()
            .then((data) => {
                this.auditTypes = data.data.datas;
            })
            .catch((err) => {
                console.log(err)
            })
        },

        getCustomSections: function() {
            DataService.getSections()
            .then((data) => {
                this.customSections = data.data.datas;
            })
            .catch((err) => {
                console.log(err)
            })
        },

        // Warn about sections that will be deleted and pages that will be hidden before switching type
        changeAuditType: function(name) {
            if (!name || name === this.audit.auditType) return
            var current = this.auditTypes.find(type => type.name === this.audit.auditType) || {sections: [], hidden: []}
            var next = this.auditTypes.find(type => type.name === name)
            if (!next) return
            var nextTemplate = (next.templates || []).find(t => t && t.locale === this.audit.language)
            var nextTemplateId = nextTemplate ? this.templateId(nextTemplate.template) : ''

            var lost = (current.sections || []).filter(field => !(next.sections || []).includes(field))
                .map(field => (this.customSections.find(s => s.field === field) || {}).name || field)
            var pageLabels = {findings: $t('findings'), network: $t('networkScan')}
            var hidden = (next.hidden || []).filter(page => !(current.hidden || []).includes(page)).map(page => pageLabels[page] || page)
            var template = nextTemplateId && nextTemplateId !== this.templateId(this.audit.template)
                ? (this.templates.find(t => t._id === nextTemplateId) || {}).name : ''

            var apply = () => {
                this.audit.auditType = name
                if (nextTemplateId) this.audit.template = nextTemplateId
            }
            var esc = this.$_.escape
            var messages = []
            if (lost.length) messages.push(esc($t('auditTypeChangeSections', {sections: lost.join(', ')})))
            if (hidden.length) messages.push(esc($t('auditTypeChangeHidden', {pages: hidden.join(', ')})))
            if (template) messages.push(esc($t('auditTypeChangeTemplate', {template: template})))
            if (!messages.length) {
                apply()
                return
            }
            messages.push(esc($t('auditTypeChangeOnSave')))
            Dialog.create({
                title: $t('auditTypeChangeTitle'),
                message: messages.join('<br><br>'),
                html: true,
                ok: {label: $t('btn.confirm'), color: lost.length ? 'negative' : 'primary'},
                cancel: {label: $t('btn.cancel'), color: 'white'}
            })
            .onOk(apply)
        },

        createSelectCompany: function(val, done) {
            var index = this.companies.findIndex(e => Utils.normalizeString(e.name) === Utils.normalizeString(val))
            if (index > -1)
                done(this.companies[index], 'add-unique')
            else
                done(val, 'add-unique')
        },
        clearCompany() {
            this.audit = this.$_.clone({...this.audit, company: null})
        },
        filterSelectCompany (val, update) {
            if (val === '') {
                update(() => this.selectCompanies = this.companies)
                return
              }
            update(() => {
                const needle = Utils.normalizeString(val)
                this.selectCompanies = rankSearchResults(this.companies, needle, v => Utils.normalizeString(v.name))
            })
        },

        getFindingSeverity: function(finding) {
            const cvssVersion = this.$settings?.report?.public?.defaultCvssVersion || '3.1'
            let severity = 'Informative'

            if (cvssVersion === '4.0' && finding.cvssv4) {
                const cvss = window.CVSS40 ? window.CVSS40.calculateCVSSFromVector(finding.cvssv4) : null
                if (cvss && cvss.success) severity = cvss.baseSeverity || 'Informative'
            } else if (finding.cvssv3 && typeof CVSS31 !== 'undefined') {
                const cvss = CVSS31.calculateCVSSFromVector(finding.cvssv3)
                if (cvss.success) severity = cvss.baseSeverity || 'Informative'
            }

            return severity === 'None' ? 'Informative' : severity
        }
    }
}
