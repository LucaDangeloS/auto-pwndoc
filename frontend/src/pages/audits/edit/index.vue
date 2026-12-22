<template>
  <div>
    <q-btn
      v-if="!drawerOpen"
      class="drawer-toggle-btn"
      round
      dense
      color="primary"
      icon="fa fa-chevron-right"
      size="sm"
      @click="drawerOpen = true"
    />
    <q-drawer side="left" v-model="drawerOpen" :width="400" :breakpoint="1024" bordered>
      <q-splitter horizontal v-model="splitterRatio" :limits="[50, 80]" style="height: 100%">
        <template v-slot:before>
          <q-list class="home-drawer">
            <q-item style="padding:0px">
              <q-item-section class="q-mx-md">{{$t('sections')}}</q-item-section>
              <q-item-section side>
                <q-btn flat dense round icon="fa fa-chevron-left" size="xs" @click="drawerOpen = false" />
              </q-item-section>
              <template v-if="$settings.reviews.enabled">
              <q-item-section side class="topButtonSection" v-if="frontEndAuditState === AUDIT_VIEW_STATE.EDIT">
                <q-btn class="q-mx-xs q-px-xs" size="11px" unelevated dense color="secondary" :label="$t('btn.topButtonSection.submitReview')" no-caps @click="toggleAskReview" >
                  <q-tooltip anchor="bottom middle" self="center left" :delay="500" content-class="text-bold">{{$t('tooltip.topButtonSection.submitReview')}}</q-tooltip> 
                </q-btn>
              </q-item-section>
              <q-item-section side class="topButtonSection" v-if="[AUDIT_VIEW_STATE.REVIEW_EDITOR, AUDIT_VIEW_STATE.REVIEW_ADMIN, AUDIT_VIEW_STATE.REVIEW_ADMIN_APPROVED].includes(frontEndAuditState)">
                <q-btn class="q-mx-xs q-px-xs" size="11px" unelevated dense color="amber-9" :label="$t('btn.topButtonSection.cancelReview')" no-caps @click="toggleAskReview" >
                  <q-tooltip anchor="bottom middle" self="center left" :delay="500" content-class="text-bold">{{$t('tooltip.topButtonSection.cancelReview')}}</q-tooltip> 
                </q-btn>
              </q-item-section>
              <q-item-section side class="topButtonSection" v-if="[AUDIT_VIEW_STATE.REVIEW, AUDIT_VIEW_STATE.REVIEW_ADMIN].includes(frontEndAuditState)">
                <q-btn class="q-mx-xs q-px-xs" size="11px" unelevated dense color="green" :label="$t('btn.topButtonSection.approve')" no-caps @click="toggleApproval" >
                  <q-tooltip anchor="bottom middle" self="center left" :delay="500" content-class="text-bold">{{$t('tooltip.topButtonSection.approve')}}</q-tooltip> 
                </q-btn>
              </q-item-section>
              <q-item-section side class="topButtonSection" v-if="[AUDIT_VIEW_STATE.REVIEW_APPROVED, AUDIT_VIEW_STATE.REVIEW_ADMIN_APPROVED, AUDIT_VIEW_STATE.APPROVED_APPROVED].includes(frontEndAuditState)">
                <q-btn class="q-mx-xs q-px-xs" size="11px" unelevated dense color="warning" :label="$t('btn.topButtonSection.removeApproval')" no-caps @click="toggleApproval" >
                  <q-tooltip anchor="bottom middle" self="center left" :delay="500" content-class="text-bold">{{$t('tooltip.topButtonSection.removeApproval')}}</q-tooltip> 
                </q-btn>
              </q-item-section>
              </template>
              <q-item-section side class="topButtonSection">
                <q-btn flat color="info" @click="generateReport">
                  <q-tooltip anchor="bottom middle" self="center left" :delay="500" content-class="text-bold">{{$t('tooltip.downloadReport')}}</q-tooltip> 
                  <i class="fa fa-download fa-lg"></i>
                </q-btn>
              </q-item-section>
            </q-item>
  
            <q-item :to='"/audits/"+auditId+"/general"'>
              <q-item-section avatar>
                <q-icon name="fa fa-cog"></q-icon>
              </q-item-section>
              <q-item-section>{{$t('generalInformation')}}</q-item-section>
            </q-item>
            
            <div class="row">
              <div v-for="(user,idx) in generalUsers" :key="idx" class="col multi-colors-bar" :style="{background:user.color}" />
            </div>
  
            <q-item
            v-if="!currentAuditType || !currentAuditType.hidden.includes('network')"
            :to="'/audits/'+auditId+'/network'"
            >
              <q-item-section avatar>
                <q-icon name="fa fa-globe"></q-icon>
              </q-item-section>
              <q-item-section>{{$t('networkScan')}}</q-item-section>
            </q-item>
  
            <div class="row">
              <div v-for="(user,idx) in networkUsers" :key="idx" class="col multi-colors-bar" :style="{background:user.color}" />
            </div>

            <q-item :to="'/audits/'+auditId+'/executive-summary'">
              <q-item-section avatar>
                <q-icon name="fa fa-file-alt"></q-icon>
              </q-item-section>
              <q-item-section>{{$t('executiveSummary')}}</q-item-section>
            </q-item>

            <div v-if="!currentAuditType || !currentAuditType.hidden.includes('findings')">
              <q-separator class="q-my-sm" />
              <q-item>
                <q-item-section avatar>
                  <q-icon name="fa fa-list"></q-icon>
                </q-item-section>
                <q-item-section>{{$t('findings')}} ({{audit.findings.length || 0}})</q-item-section>
                <q-item-section avatar>
                  <q-btn
                  @click="$router.push('/audits/'+auditId+'/findings/add').catch(err=>{})"
                  icon="add"
                  round
                  dense
                  color="secondary"
                  v-if="frontEndAuditState === AUDIT_VIEW_STATE.EDIT"
                  />
                </q-item-section>
              </q-item>
              <q-item v-if="audit.findings.length" dense>
                <q-item-section>
                  <q-select
                    v-model="findingGrouping"
                    :options="findingGroupingOptions"
                    :label="$t('groupFindingsBy')"
                    dense outlined emit-value map-options
                  />
                </q-item-section>
              </q-item>

              <div v-for="categoryFindings of visibleFindingGroups" :key="categoryFindings.key">
                <q-item>
                  <q-item-section>
                    <q-item-label header>{{categoryFindings.category}}</q-item-label>
                  </q-item-section>
                  <q-item-section avatar>
                    <q-btn icon="sort" flat v-if="categoryFindings.sortOption && frontEndAuditState === AUDIT_VIEW_STATE.EDIT">
                      <q-tooltip anchor="bottom middle" self="center left" :delay="500" content-class="text-bold">{{$t('tooltip.sortOptions')}}</q-tooltip>
                      <q-menu content-style="width: 300px" anchor="bottom middle" self="top left">
                        <q-item>
                          <q-item-section>
                            <q-toggle 
                            v-model="categoryFindings.sortOption.sortAuto" 
                            :label="$t('automaticSorting')"
                            @update:modelValue="updateSortFindings"
                            />
                          </q-item-section>
                        </q-item>
                        <q-separator />
                        <q-item>
                          <q-item-section>
                            <q-item-label>{{$t('sortBy')}}</q-item-label>
                          </q-item-section>
                        </q-item>
                        <q-item>
                          <q-item-section>
                            <q-option-group
                            v-model="categoryFindings.sortOption.sortValue"
                            :options="getSortOptions(categoryFindings.sortOption.category)"
                            type="radio"
                            :disable="!categoryFindings.sortOption.sortAuto"
                            @update:modelValue="updateSortFindings"
                            />
                          </q-item-section>
                        </q-item>
                        <q-separator />
                        <q-item>
                          <q-item-section>
                            <q-btn 
                            flat
                            icon="fa fa-long-arrow-alt-up"
                            :label="$t('ascending')"
                            dense
                            no-caps
                            align="left"
                            :disable="!categoryFindings.sortOption.sortAuto"
                            :color="(categoryFindings.sortOption.sortOrder === 'asc')?'green':''" 
                            @click="categoryFindings.sortOption.sortOrder = 'asc'; updateSortFindings()" 
                            />
                          </q-item-section>
                        </q-item>
                        <q-item>
                          <q-item-section>
                            <q-btn 
                            flat
                            icon="fa fa-long-arrow-alt-down"
                            :label="$t('descending')"
                            dense
                            no-caps
                            align="left"
                            :disable="!categoryFindings.sortOption.sortAuto"
                            :color="(categoryFindings.sortOption.sortOrder === 'desc')?'green':''" 
                            @click="categoryFindings.sortOption.sortOrder = 'desc'; updateSortFindings()" 
                            />
                          </q-item-section>
                        </q-item>
                      </q-menu>
                    </q-btn>
                  </q-item-section>
                </q-item>
                <q-list no-border>
                  <div v-for="subGroup of categoryFindings.subGroups" :key="subGroup.subcategory">
                  <q-item v-if="subGroup.subcategory" dense class="q-pl-lg q-pb-none" style="min-height: 24px">
                    <q-item-section>
                      <q-item-label caption class="text-weight-medium">{{subGroup.subcategory}}</q-item-label>
                    </q-item-section>
                  </q-item>
                  <draggable
                  v-model="subGroup.findings"
                  :disabled="!categoryFindings.sortOption"
                  @end="moveFindingPosition($event, subGroup)"
                  handle=".handle"
                  ghost-class="drag-ghost"
                  item-key="_id"
                >
                  <template #item="{ element: finding }">
                    <div>
                      <q-item
                        dense
                        class="cursor-pointer"
                        :to="'/audits/' + auditId + '/findings/' + finding._id"
                      >
                        <q-item-section
                          side
                          v-if="categoryFindings.sortOption && !categoryFindings.sortOption.sortAuto && frontEndAuditState === AUDIT_VIEW_STATE.EDIT"
                        >
                          <q-icon
                            name="mdi-arrow-split-horizontal"
                            class="cursor-pointer handle"
                            color="grey"
                          />
                        </q-item-section>
                        <q-item-section side>
                          <q-chip
                            size="sm"
                            square
                            :style="getFindingChipStyle(finding)"
                          >
                            {{ getFindingSeverity(finding).substring(0, 1) }}
                          </q-chip>
                        </q-item-section>
                        <q-item-section>
                          <span>{{ finding.title }}</span>
                        </q-item-section>
                        <q-item-section side v-if="getFindingStatusMeta(finding).value !== 1">
                          <q-icon
                            :name="getFindingStatusMeta(finding).icon"
                            :color="getFindingStatusMeta(finding).color"
                          >
                            <q-tooltip :delay="300">{{ $t(getFindingStatusMeta(finding).labelKey) }}</q-tooltip>
                          </q-icon>
                        </q-item-section>
                      </q-item>

                      <div class="row">
                        <div
                          v-for="user in filteredFindingUsers(finding._id)"
                          :key="user._id"
                          class="col multi-colors-bar"
                          :style="{ background: user.color }"
                        />
                      </div>
                    </div>
                  </template>
                </draggable>
                </div>

                </q-list>
              </div>
              <q-separator class="q-my-sm" />
            </div>
            <q-list v-for="section of audit.sections" :key="section._id">
              <q-item :to="'/audits/'+auditId+'/sections/'+section._id">
                <q-item-section avatar>
                  <q-icon :name="getSectionIcon(section)"></q-icon>
                </q-item-section>
                <q-item-section>
                  <span>{{section.name}}</span>
                </q-item-section>
              </q-item>
              <div class="row">
                <div v-for="(user, idx) in filteredSectionUsers(section._id)" :key="user._id || idx" class="col multi-colors-bar" :style="{ background: user.color }" />
              </div>
            </q-list>
          </q-list>
        </template>
        <template v-slot:after>
          <q-list>
            <q-separator />
            <q-item class="q-py-lg">
              <q-item-section avatar>
                <q-icon name="fa fa-user"></q-icon>
              </q-item-section>
              <q-item-section>{{$t('usersConnected')}}</q-item-section>	
            </q-item>
            <q-list dense>
              <q-item v-for="user of users" :key="user._id">
                <q-item-section side>
                  <q-chip :style="{'background-color':user.color}" square size="sm" />
                </q-item-section>
                <q-item-section>
                  <span v-if="user.me">{{user.username}} ({{$t('me')}})</span>
                  <span v-else>{{user.username}}</span>
                </q-item-section>
              </q-item>
            </q-list>
          </q-list>
        </template>
        
      </q-splitter>
    </q-drawer>
    <router-view :key="$route.fullPath" :frontEndAuditState="frontEndAuditState" :parentState="audit.state" :parentApprovals="audit.approvals" :audit="audit" :parent-audit="audit" @refresh-audit="getAudit" />
    </div>
  </template>
  
  <script>
import { defineComponent } from 'vue';

import { Loading, Notify, QSpinnerGears, colors } from 'quasar';
import draggable from 'vuedraggable'

import AuditService from '@/services/audit';
import UserService from '@/services/user';
import DataService from '@/services/data';
import Utils from '@/services/utils';
import { groupFindingsByScope } from '@/services/finding-scope';
import { groupFindingsBySeverity, severityForScore } from '@/services/finding-severity';

import { $t } from '@/boot/i18n';

export default defineComponent({
  data () {
      return {
        drawerOpen: true,
        auditId: "",
        findings: [],
        users: [],
        audit: {findings: []},
        sections: [],
        splitterRatio: 80,
        loading: true,
        vulnCategories: [],
        customFields: [],
        auditTypes: [],
        vulnCategories: [],
        findingList: [],
        findingGrouping: 'methodology',
        frontEndAuditState: Utils.AUDIT_VIEW_STATE.EDIT_READONLY,
        AUDIT_VIEW_STATE: Utils.AUDIT_VIEW_STATE,
        userService: UserService
      }
  },

  components: {
    draggable
  },

  created: function() {
    Loading.show();
    this.auditId = this.$route.params.auditId;
    this.getCustomFields();
    this.getAuditTypes();
    this.handleSocket();
    this.getAudit(); // Calls getSections
    
    // S'assurer que CVSS 4.0 est chargé si nécessaire
    this.ensureCvss40Loaded();
    
    Loading.hide();				
  },

  unmounted: function() {
    this._auditRequest++;
    this.$socket.emit('leave', {username: UserService.user.username, room: this.auditId});
    for (const [event, handler] of Object.entries(this._auditSocketHandlers)) {
      this.$socket.off(event, handler);
    }
  },

  watch: {
    'audit.findings': {
      handler(newVal, oldVal) {
        var result = _.chain(this.audit.findings)
        .groupBy(f => this.findingTaxonomyCategory(f))
        .map((value, key) => {
          var sortOption = this.audit.sortFindings.find(option => option.category === key) // Get sort option saved in audit

          if (!sortOption) { // no option for category in audit
            sortOption = this.vulnCategories.find(e => e.name === key) // Get sort option from default in vulnerability category
            if (sortOption) // found sort option from vuln categories
              sortOption.category = sortOption.name
            else // no default option or category don't exist
              sortOption = {category: key, sortValue: 'cvssScore', sortOrder: 'desc', sortAuto: true} // set a default sort option

            this.audit.sortFindings.push({
              category: sortOption.category,
              sortValue: sortOption.sortValue,
              sortOrder: sortOption.sortOrder,
              sortAuto: sortOption.sortAuto
            })
          }

          // Trier les vulnérabilités selon l'option de tri
          if (sortOption.sortAuto) {
            value = this.sortFindingsByOption(value, sortOption);
          }

          // Second grouping level: taxonomy subcategory (empty label groups first)
          var subGroups = _.chain(value)
          .groupBy(f => (f.taxonomies && f.taxonomies[0] && f.taxonomies[0].subcategory) || '')
          .map((findings, subcategory) => ({subcategory, findings}))
          .sortBy(group => group.subcategory)
          .value()

          return {key: `methodology:${key}`, category: key, subGroups: subGroups, sortOption: sortOption}
        })
        .sortBy('category')
        .value()

        // Alphabetical category order, uncategorized findings last
        this.findingList = result.filter(g => g.category !== 'No Category')
          .concat(result.filter(g => g.category === 'No Category'))
      },
      deep: true,
      immediate: true
    }
  },

  computed: {
    findingGroupingOptions() {
      return [
        {label: this.$t('findingsByMethodology'), value: 'methodology'},
        {label: this.$t('findingsByScope'), value: 'scope'},
        {label: this.$t('findingsByCvss'), value: 'cvss'}
      ];
    },
    visibleFindingGroups() {
      if (this.findingGrouping === 'methodology') return this.findingList;
      if (this.findingGrouping === 'cvss') {
        return groupFindingsBySeverity(this.audit.findings, finding => this.getFindingCvssScore(finding, this.defaultCvssVersion))
          .map(([severity, findings]) => ({
            key: `cvss:${severity}`,
            category: this.$t(severity.toLowerCase()),
            subGroups: [{subcategory: '', findings}]
          }));
      }
      return groupFindingsByScope(this.audit.findings).map(({scope, findings}) => ({
        key: `scope:${scope}`,
        category: scope || this.$t('noFindingScope'),
        subGroups: [{subcategory: '', findings}]
      }));
    },
    defaultCvssVersion() {
      return this.$settings?.report?.public?.defaultCvssVersion || '3.1';
    },
    generalUsers: function() {return this.users.filter(user => user.menu === 'general')},
    networkUsers: function() {return this.users.filter(user => user.menu === 'network')},
    findingUsers: function() {return this.users.filter(user => user.menu === 'editFinding')},
    sectionUsers: function() {return this.users.filter(user => user.menu === 'editSection')},

    currentAuditType: function() {
      return this.auditTypes.find(e => e.name === this.audit.auditType)
    }
  },

  methods: {
    sortFindingsByOption: function(findings, sortOption) {
      // Cloner le tableau pour éviter de modifier l'original
      const sortedFindings = [...findings];
      
      // Déterminer quelle version CVSS utiliser basée sur les paramètres de la plateforme
      let cvssVersion = '3.1'; // Par défaut
      if (this.$settings.report && this.$settings.report.public.defaultCvssVersion) {
        cvssVersion = this.$settings.report.public.defaultCvssVersion;
      }
      
      sortedFindings.sort((a, b) => {
        let scoreA, scoreB;
        
        // Obtenir le score selon la version CVSS et l'option de tri
        if (sortOption.sortValue === 'cvssScore') {
          scoreA = this.getFindingCvssScore(a, cvssVersion);
          scoreB = this.getFindingCvssScore(b, cvssVersion);
        } else if (sortOption.sortValue === 'cvssTemporalScore') {
          scoreA = this.getFindingCvssTemporalScore(a, cvssVersion);
          scoreB = this.getFindingCvssTemporalScore(b, cvssVersion);
        } else if (sortOption.sortValue === 'cvssEnvironmentalScore') {
          scoreA = this.getFindingCvssEnvironmentalScore(a, cvssVersion);
          scoreB = this.getFindingCvssEnvironmentalScore(b, cvssVersion);
        } else {
          // Pour les autres options de tri, utiliser la valeur directe
          scoreA = a[sortOption.sortValue] || 0;
          scoreB = b[sortOption.sortValue] || 0;
        }
        
        // Tri ascendant ou descendant
        if (sortOption.sortOrder === 'asc') {
          return scoreA - scoreB;
        } else {
          return scoreB - scoreA;
        }
      });
      
      return sortedFindings;
    },
    
    getFindingCvssScore: function(finding, cvssVersion) {
      if (cvssVersion === '4.0' && finding.cvssv4) {
        // Utiliser CVSS 4.0 si disponible
        const cvss = window.CVSS40 ? window.CVSS40.calculateCVSSFromVector(finding.cvssv4) : null;
        return cvss && cvss.success ? parseFloat(cvss.baseMetricScore) || 0 : 0;
      } else {
        // Fallback vers CVSS 3.1
        const cvss = CVSS31.calculateCVSSFromVector(finding.cvssv3);
        return cvss.success ? parseFloat(cvss.baseMetricScore) || 0 : 0;
      }
    },
    
    getFindingCvssTemporalScore: function(finding, cvssVersion) {
      if (cvssVersion === '4.0' && finding.cvssv4) {
        // CVSS 4.0 utilise threatSeverity au lieu de temporalSeverity
        const cvss = window.CVSS40 ? window.CVSS40.calculateCVSSFromVector(finding.cvssv4) : null;
        return cvss && cvss.success ? parseFloat(cvss.threatMetricScore) || 0 : 0;
      } else {
        // Fallback vers CVSS 3.1
        const cvss = CVSS31.calculateCVSSFromVector(finding.cvssv3);
        return cvss.success ? parseFloat(cvss.temporalMetricScore) || 0 : 0;
      }
    },
    
    getFindingCvssEnvironmentalScore: function(finding, cvssVersion) {
      if (cvssVersion === '4.0' && finding.cvssv4) {
        const cvss = window.CVSS40 ? window.CVSS40.calculateCVSSFromVector(finding.cvssv4) : null;
        return cvss && cvss.success ? parseFloat(cvss.environmentalMetricScore) || 0 : 0;
      } else {
        // Fallback vers CVSS 3.1
        const cvss = CVSS31.calculateCVSSFromVector(finding.cvssv3);
        return cvss.success ? parseFloat(cvss.environmentalMetricScore) || 0 : 0;
      }
    },
    
    ensureCvss40Loaded: function() {
      // Vérifier si CVSS 4.0 est chargé et si on en a besoin
      if (this.$settings.report && this.$settings.report.public.defaultCvssVersion === '4.0') {
        if (!window.CVSS40) {
          // Le script est déjà inclus dans index.template.html, on attend qu'il se charge
          this.waitForCvss40();
        }
      }
    },
    
    waitForCvss40: function() {
      if (window.CVSS40) {
        return;
      }
      
      // Attendre que CVSS 4.0 soit chargé
      setTimeout(() => this.waitForCvss40(), 100);
    },
    
    getFindingStatusMeta: function(finding) {
      return Utils.getFindingStatusMeta(finding.status)
    },

    getFindingColor: function(finding) {
      let severity = this.getFindingSeverity(finding)

      if(this.$settings?.report?.public?.cvssColors) {
        const severityColorName = `${severity.toLowerCase()}Color`;
        const cvssColors = this.$settings.report.public.cvssColors;

        return cvssColors[severityColorName] || cvssColors.noneColor;
      } else {
        switch(severity) {
          case "Low": 
            return "#008000";
          case "Medium":
            return "#f9a009";
          case "High":
            return "#fe0000";
          case "Critical":
            return "#212121";
          default:
            return "#4a86e8";
        }
      }
    },
    getFindingChipStyle(finding) {
      const background = this.getFindingColor(finding);
      return {background, color: colors.luminosity(background) >= 0.179 ? '#000' : '#fff'};
    },
    findingTaxonomyCategory: function(finding) {
      return (finding.taxonomies && finding.taxonomies[0] && finding.taxonomies[0].category) || 'No Category'
    },
    filteredFindingUsers(findingId) {
      return this.findingUsers.filter(user => user.finding === findingId)
    },
    filteredSectionUsers(sectionId) {
      return this.sectionUsers.filter(user => user.section === sectionId)
    },
    getFindingSeverity: function(finding) {
      if (this.findingGrouping === 'cvss') return severityForScore(this.getFindingCvssScore(finding, this.defaultCvssVersion));
      let severity = "None"
      
      // Déterminer quelle version CVSS utiliser basée sur les paramètres de la plateforme
      let cvssVersion = '3.1'; // Par défaut
      if (this.$settings.report && this.$settings.report.public.defaultCvssVersion) {
        cvssVersion = this.$settings.report.public.defaultCvssVersion;
      }
      
      let cvss;
      if (cvssVersion === '4.0' && finding.cvssv4) {
        // Utiliser CVSS 4.0 si disponible
        cvss = window.CVSS40 ? window.CVSS40.calculateCVSSFromVector(finding.cvssv4) : null;
        if (cvss && cvss.success) {
          severity = cvss.baseSeverity;

          let category = this.findingTaxonomyCategory(finding);
          let sortOption = this.audit.sortFindings.find(e => e.category === category);

          if (sortOption) {
            if (sortOption.sortValue === "cvssEnvironmentalScore")
              severity = cvss.environmentalSeverity;
            else if (sortOption.sortValue === "cvssTemporalScore")
              severity = cvss.threatSeverity; // CVSS 4.0 utilise threatSeverity au lieu de temporalSeverity
          }
        }
      } else {
        // Fallback vers CVSS 3.1
        cvss = CVSS31.calculateCVSSFromVector(finding.cvssv3);
        if (cvss.success) {
          severity = cvss.baseSeverity;

          let category = this.findingTaxonomyCategory(finding);
          let sortOption = this.audit.sortFindings.find(e => e.category === category);
          
          if (sortOption) {
            if (sortOption.sortValue === "cvssEnvironmentalScore")
              severity = cvss.environmentalSeverity;
            else if (sortOption.sortValue === "cvssTemporalScore")
              severity = cvss.temporalSeverity;
          }
        }
      }
      
      return severity;
    },

    getMenuSection: function() {
      const { name, params } = this.$route;
      if (name === 'general' || name === 'executiveSummary')
        return {menu: 'general', room: this.auditId}
      else if (name === 'network')
        return {menu: 'network', room: this.auditId}
      else if (name === 'addFindings')
        return {menu: 'addFindings', room: this.auditId}
      else if (name === 'editFinding' && params.findingId)
        return {menu: 'editFinding', finding: params.findingId, room: this.auditId}
      else if (name === 'editSection' && params.sectionId)
        return {menu: 'editSection', section: params.sectionId, room: this.auditId}
      
      return {menu: 'undefined', room: this.auditId}
    },

    // Sockets handle
    handleSocket: function() {
      const join = () => {
        this.$socket.emit('join', {username: UserService.user.username, room: this.auditId});
        this.$socket.emit('menu', this.getMenuSection());
      };
      this._auditSocketHandlers = {
        roomUsers: users => {
          this.users = users.map(user => user.username === UserService.user.username
            ? {...user, color: '#77C84E', me: true}
            : user);
          const currentUser = this.users.findIndex(user => user.me);
          if (currentUser > 0) this.users.unshift(this.users.splice(currentUser, 1)[0]);
        },
        updateUsers: () => this.$socket.emit('updateUsers', {room: this.auditId}),
        updateAudit: () => this.getAudit(),
        connect: () => {
          join();
          this.getAudit();
        },
      };
      for (const [event, handler] of Object.entries(this._auditSocketHandlers)) {
        this.$socket.on(event, handler);
      }
      if (this.$socket.connected) join();
    },
    // Tells the UI if the user is supposed to be reviewing the audit
    isUserAReviewer: function() {
      var isAuthor = this.audit.creator._id === UserService.user.id;
      var isCollaborator = this.audit.collaborators.some((element) => element._id === UserService.user.id);
      var isReviewer = this.audit.reviewers.some((element) => element._id === UserService.user.id);
      var hasReviewAll = UserService.isAllowed('audits:review-all');
      return !(isAuthor || isCollaborator) && (isReviewer || hasReviewAll);
    },

    // Tells the UI if the user is supposed to be editing the audit
    isUserAnEditor: function() {
      var isAuthor = this.audit.creator._id === UserService.user.id;
      var isCollaborator = this.audit.collaborators.some((element) => element._id === UserService.user.id);
      var hasUpdateAll = UserService.isAllowed('audits:update-all');
      return (isAuthor || isCollaborator || hasUpdateAll);
    },

    userHasAlreadyApproved: function() {
      return this.audit.approvals.some((element) => element._id === UserService.user.id);
    },

    getUIState: function() {
      if(!this.$settings.reviews.enabled || this.audit.state === "EDIT") {
        this.frontEndAuditState = this.isUserAnEditor() ? Utils.AUDIT_VIEW_STATE.EDIT : Utils.AUDIT_VIEW_STATE.EDIT_READONLY;
      } 
      else if (this.audit.state === "REVIEW") {
        if (!this.isUserAReviewer()) {
          this.frontEndAuditState = this.isUserAnEditor()? Utils.AUDIT_VIEW_STATE.REVIEW_EDITOR : Utils.AUDIT_VIEW_STATE.REVIEW_READONLY;
          return;
        }
        if (this.isUserAnEditor()) {
          this.frontEndAuditState = this.userHasAlreadyApproved() ? Utils.AUDIT_VIEW_STATE.REVIEW_ADMIN_APPROVED : Utils.AUDIT_VIEW_STATE.REVIEW_ADMIN;
          return;
        }
        this.frontEndAuditState = this.userHasAlreadyApproved() ? Utils.AUDIT_VIEW_STATE.REVIEW_APPROVED : Utils.AUDIT_VIEW_STATE.REVIEW;
      } 
      else if (this.audit.state === "APPROVED") {
        if (!this.isUserAReviewer()) {
          this.frontEndAuditState = Utils.AUDIT_VIEW_STATE.APPROVED_READONLY;
        } else {
          this.frontEndAuditState = this.userHasAlreadyApproved() ? Utils.AUDIT_VIEW_STATE.APPROVED_APPROVED : Utils.AUDIT_VIEW_STATE.APPROVED
        }
      }
    },

    async getAudit() {
      const request = this._auditRequest = (this._auditRequest || 0) + 1;
      try {
        // Type-root taxonomy rows supply default finding sorting.
        if (this.loading) {
          const {data} = await DataService.getVulnerabilityTaxonomy();
          if (request !== this._auditRequest) return;
          this.vulnCategories = (data.datas || [])
            .filter(row => !row.category && !row.subcategory)
            .map(row => ({
              name: row.type,
              sortValue: row.sortValue || 'cvssScore',
              sortOrder: row.sortOrder || 'desc',
              sortAuto: row.sortAuto ?? true
            }));
        }
        const data = await AuditService.getAudit(this.auditId);
        if (request !== this._auditRequest) return;
        this.audit = data.data.datas;
        this.getUIState();
        this.getSections();
        this.loading = false;
      } catch (err) {
        if (request !== this._auditRequest) return;
        if (err.response?.status === 403)
          this.$router.push({name: '403', params: {error: err.response.data.datas}})
        else if (err.response?.status === 404)
          this.$router.push({name: '404', params: {error: err.response.data.datas}})
        else console.error(err);
      }
    },

    getCustomFields: function() {
      DataService.getCustomFields()
      .then((data) => {
        this.customFields = data.data.datas;
      })
      .catch((err) => {
        console.log(err);
      })
    },

    getSections: function() {
      DataService.getSections()
      .then((data) => {
        this.sections = data.data.datas;
      })
      .catch((err) => {
        console.log(err);
      })
    },

    getSectionIcon: function(section) {
      var section = this.sections.find(e => e.field === section.field)
      if (section)
        return section.icon || 'notes'
      return 'notes'
    },

    getAuditTypes: function() {
      DataService.getAuditTypes()
      .then((data) => {
        this.auditTypes = data.data.datas;
      })
      .catch((err) => {
        console.log(err);
      })
    },

    // Convert blob to text
    BlobReader: function(data) {
      const fileReader = new FileReader();

      return new Promise((resolve, reject) => {
        fileReader.onerror = () => {
          fileReader.abort()
          reject(new Error('Problem parsing blob'));
        }

        fileReader.onload = () => {
          resolve(fileReader.result)
        }

        fileReader.readAsText(data)
      })
    },

    generateReport: function() {
      const downloadNotif = Notify.create({
        spinner: QSpinnerGears,
        message: 'Generating the Report',
        color: "blue",
        timeout: 0,
        group: false
      })
      AuditService.generateAuditReport(this.auditId)
      .then(response => {
        var blob = new Blob([response.data], {type: "application/octet-stream"});
        var link = document.createElement('a');
        link.href = window.URL.createObjectURL(blob);
        link.download = decodeURIComponent(response.headers['content-disposition'].split('"')[1]);
        document.body.appendChild(link);
        link.click();
        link.remove();
        
        const archiveFailed = response.headers['x-audit-archive-sync'] === 'failed'
        downloadNotif({
          icon: archiveFailed ? 'warning' : 'done',
          spinner: false,
          message: archiveFailed ? $t('reportArchiveSyncFailed') : 'Report successfully generated',
          color: archiveFailed ? 'warning' : 'green',
          timeout: archiveFailed ? 7000 : 2500
        })
      })
      .catch( async err => {
        var message = "Error generating template"
        if (err.response && err.response.data) {
          var blob = new Blob([err.response.data], {type: "application/json"})
          var blobData = await this.BlobReader(blob)
          message = JSON.parse(blobData).datas
        }
        downloadNotif()
        Notify.create({
          message: message,
          type: 'negative',
          textColor:'white',
          position: 'top',
          closeBtn: true,
          timeout: 0,
          classes: "text-pre-wrap"
        })
      })
    },

    updateSortFindings: function() {
      AuditService.updateAuditSortFindings(this.auditId, {sortFindings: this.audit.sortFindings})
    },

    getSortOptions: function(category) {
      var options = [
        {label: $t('cvssScore'), value: 'cvssScore'},
        {label: $t('cvssTemporalScore'), value: 'cvssTemporalScore'},
        {label: $t('cvssEnvironmentalScore'), value: 'cvssEnvironmentalScore'},
        {label: $t('priority'), value: 'priority'},
        {label: $t('remediationDifficulty'), value: 'remediationComplexity'}
      ]
      var allowedFieldTypes = ['date', 'input', 'radio', 'select']
      this.customFields.forEach(e => {
        if (
          (e.display === 'finding' || e.display === 'vulnerability') && 
          (!e.displaySub || e.displaySub === category) && 
          allowedFieldTypes.includes(e.fieldType)
        ) {
          options.push({label: e.label, value: e.label})
        }
      })
      return options
    },

    // Displayed groups (taxonomy category/subcategory) are not contiguous in
    // audit.findings, so map the drag to real indexes through finding ids:
    // place the moved finding next to its new neighbor within the subgroup.
    moveFindingPosition: function(event, subGroup) {
      if (event.oldIndex === event.newIndex) return

      var moved = subGroup.findings[event.newIndex]
      var oldIndex = this.audit.findings.findIndex(e => e._id === moved._id)
      if (oldIndex < 0) return

      var newIndex
      if (event.newIndex > 0) {
        var prevIndex = this.audit.findings.findIndex(e => e._id === subGroup.findings[event.newIndex - 1]._id)
        newIndex = oldIndex > prevIndex ? prevIndex + 1 : prevIndex
      }
      else {
        var nextIndex = this.audit.findings.findIndex(e => e._id === subGroup.findings[1]._id)
        newIndex = oldIndex < nextIndex ? nextIndex - 1 : nextIndex
      }
      if (newIndex < 0 || newIndex === oldIndex) return

      AuditService.updateAuditFindingPosition(this.auditId, {oldIndex: oldIndex, newIndex: newIndex})
      .then(msg => this.getAudit())
      .catch(err => {
        console.log(err.response.data.datas)
        Notify.create({
          message: err.response.data.datas || err.message,
          color: 'negative',
          textColor:'white',
          position: 'top-right'
        })
        this.getAudit()
      })
    },

    toggleAskReview: function() {
      AuditService.updateReadyForReview(this.auditId, { state: this.audit.state === "EDIT" ? "REVIEW" : "EDIT" })
      .then(() => {
        this.audit.state = this.audit.state === "EDIT" ? "REVIEW" : "EDIT";
        this.getUIState();
        Notify.create({
          message: $t('msg.auditReviewUpdateOk'),
          color: 'positive',
          textColor:'white',
          position: 'top-right'
        })
      })
      .catch((err) => {     
        console.log(err)
        Notify.create({
          message: err.response.data.datas || err.message,
          color: 'negative',
          textColor:'white',
          position: 'top-right'
        })
      });
    },

    toggleApproval: function() {
      AuditService.toggleApproval(this.auditId)
      .then(() => {
        Notify.create({
          message: $t('msg.auditApprovalUpdateOk'),
          color: 'positive',
          textColor:'white',
          position: 'top-right'
        })
      })
      .catch((err) => {          
        console.log(err)
        Notify.create({
          message: err.response.data.datas || err.message,
          color: 'negative',
          textColor:'white',
          position: 'top-right'
        })
      });
    }
  },
});
</script>
  
  <style lang="stylus">
  .edit-container {
      margin-top: 50px;
      /*margin-left: 0px; Cancel q-col-gutter-md for left*/
      /*margin-right: 16px; Cancel q-col-gutter-md for right*/
  }
  
  .edit-breadcrumb {
      position: fixed;
      top: 50px;
      right: 0;
      left: 300px;
      z-index: 1;
  }
  
  .q-menu > .q-item--active {
      color: white;
      background-color: $blue-14;
  }
  
  .card-screenshots {
    height: calc(100vh - 120px); /* 100% Full-height */
    overflow-x: hidden; /* Disable horizontal scroll */
    margin-right: 16px;
  }
  
  .affix {
    width: calc(16.6667% - 69px);
  }
  
  .caption-text input {
      text-align: center;
  }
  
  .multi-colors-bar {
    height: 5px;
  }
  
  .drawer-footer {
    // left: 0!important;
    // height: 30%;
    background-color: white;
    color: black;
    font-size: 12px;
  }
  
  .edit-drawer {
    // height: 70%;
  
  }
  
  .topButtonSection {
      padding-left: 0px!important;
    padding-right: 0px!important;
  }

  .drawer-toggle-btn {
    position: fixed;
    top: 66px;
    left: 8px;
    z-index: 3;
    opacity: 0.85;
  }
  </style>
  
