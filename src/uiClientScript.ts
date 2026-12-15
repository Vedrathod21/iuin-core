export function renderUiClientScript(): string {
  return `    const VIEW_TITLES = {
      research: '01 · Collaborative Research',
      network: '02 · Interactive Node Mesh',
      'knowledge-graph': '03 · Interactive Knowledge Graph & Vector RAG',
      verification: '04 · Expert Verification & Multi-Source NLI',
      domains: '05 · Departments & 20 Domains',
      uicp: '06 · UICP 0.2 & Federated Ed25519 Keys',
      workflows: '07 · Visual DAG Workflow Builder',
      tools: '08 · Sandboxed Tools & WASM Runner',
      models: '09 · Universal AI Model Hub & Telemetry',
      agents: '10 · Multi-Agent Ecosystem & Delegation',
      marketplace: '11 · Distributed Compute, DLQ & Marketplace 2.0',
      artifacts: '12 · Deliverables & S3 Object Artifacts',
      memory: '13 · Scoped Memory & Retention Governance',
      security: '14 · RBAC, Organizations & Prompt Defense',
      developer: '15 · Multi-Region Cluster, OTel & Live Ops'
    };

    let networkCache = { nodes: [], connections: [], departments: [] };
    let selectedKnowledgeId = null;
    let tracedTaskContext = null;
    let selectedTopologyNodeId = null;
    let kgCache = { nodes: [], edges: [] };
    let selectedKgNode = null;

    function esc(str) {
      if (str === null || str === undefined) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function switchView(rawViewId) {
      const viewId = rawViewId === 'ops' ? 'memory' : rawViewId;
      document.querySelectorAll('[id^="view-"]').forEach(el => el.classList.add('hidden'));
      document.querySelectorAll('.nav-item').forEach(btn => {
        btn.classList.remove('active', 'text-[#F4F3EF]');
        btn.classList.add('text-[#929CAB]');
      });

      const target = document.getElementById('view-' + viewId);
      if (target) target.classList.remove('hidden');

      const navBtn = document.getElementById('nav-' + viewId);
      if (navBtn) {
        navBtn.classList.add('active', 'text-[#F4F3EF]');
        navBtn.classList.remove('text-[#929CAB]');
      }

      const bc = document.getElementById('breadcrumbLabel');
      if (bc) bc.textContent = 'Cloud Dynasty · IUIN Core / ' + (VIEW_TITLES[viewId] || viewId);

      if (viewId === 'network') refreshNetwork();
      if (viewId === 'knowledge-graph') refreshKnowledgeGraphView();
      if (viewId === 'verification') refreshVerification();
      if (viewId === 'domains') refreshDomainsView();
      if (viewId === 'uicp') refreshReproducibility();
      if (viewId === 'workflows') { renderVisualDag(); refreshWorkflowsAndTools(); }
      if (viewId === 'tools') refreshToolsAndSandbox();
      if (viewId === 'models') refreshModelsAndAgents();
      if (viewId === 'agents') refreshAgentsView();
      if (viewId === 'marketplace') refreshMarketplaceAndWorkers();
      if (viewId === 'artifacts') refreshArtifactsView();
      if (viewId === 'memory') refreshMemoryAndRetention();
      if (viewId === 'security') refreshSecurityView();
      if (viewId === 'developer') refreshDeveloperView();
    }

    let activeReportData = null;
    let activeReportTab = 'overview';

    async function loadSystemSummary() {
      try {
        const res = await fetch('/health');
        if (!res.ok) return;
        const data = await res.json();
        const el = document.getElementById('systemHealthText');
        const modeSelect = document.getElementById('taskExecutionMode');
        if (modeSelect && (data.mock_mode || !data.gemini_configured)) {
          modeSelect.value = 'mock';
        }
        if (el) {
          el.textContent = (!data.mock_mode && data.gemini_configured ? 'Gemini Live Ready' : 'Prototype Mode Ready') + ' · Region: ' + (data.region || 'us-central1') + ' · 15-View Control Center';
        }
        refreshTaskHistory();
        loadTaskDomainCheckboxes();
      } catch (_) {}
    }

    async function loadTaskDomainCheckboxes() {
      try {
        const res = await fetch('/v1/domains');
        if (!res.ok) return;
        const domains = await res.json();
        const box = document.getElementById('taskDomainSelector');
        if (!box) return;
        box.innerHTML = domains.map(d =>
          '<label class="flex items-center gap-1.5 cursor-pointer truncate" title="' + esc(d.department) + '">' +
            '<input type="checkbox" name="taskTargetDomain" value="' + esc(d.key) + '" class="rounded border-[#252F3D] bg-[#080F1D] text-[#C8A96B] shrink-0" />' +
            '<span class="truncate">' + (d.team_tier === 'specialized_team' ? '★ ' : '') + esc(d.name) + '</span>' +
          '</label>'
        ).join('');
      } catch (_) {}
    }

    function clearSelectedDomains() {
      document.querySelectorAll('input[name="taskTargetDomain"]').forEach(cb => { cb.checked = false; });
    }

    async function refreshTaskHistory() {
      try {
        const res = await fetch('/v1/tasks');
        if (!res.ok) return;
        const items = await res.json();
        const box = document.getElementById('taskHistoryList');
        if (!box) return;
        if (!items.length) {
          box.innerHTML = '<div class="text-[#929CAB]">No tasks executed yet.</div>';
          return;
        }
        box.innerHTML = items.slice(0, 8).map(t =>
          '<button onclick="loadTaskById(\\'' + esc(t.task_id) + '\\')" class="w-full text-left p-2.5 rounded bg-[#030509] border border-[#252F3D]/80 hover:border-[#AAB7C8]/50 transition-colors flex items-center justify-between gap-2">' +
            '<div class="min-w-0"><div class="text-[#D9E0E8] font-medium truncate">' + esc(t.title) + '</div>' +
            '<div class="text-[#929CAB] font-mono-tabular">' + esc(t.task_id) + ' · ' + esc(t.execution_mode || 'mock') + ' · ' + esc(t.human_review_status) + '</div></div>' +
            '<span class="font-mono-tabular text-[#C8A96B] shrink-0">' + esc(t.status) + '</span>' +
          '</button>'
        ).join('');
      } catch (_) {}
    }

    async function loadTaskById(taskId) {
      const res = await fetch('/v1/tasks/' + encodeURIComponent(taskId));
      if (!res.ok) return;
      renderTaskReport(await res.json());
    }

    // ---------- VIEW 1: COLLABORATIVE RESEARCH ----------
    async function submitTask(e) {
      e.preventDefault();
      const btn = document.getElementById('btnSubmitTask');
      btn.disabled = true;
      btn.textContent = 'Coordinating Nodes & UAMIE Engine...';

      const selectedDomains = Array.from(document.querySelectorAll('input[name="taskTargetDomain"]:checked')).map(cb => cb.value);
      const payload = {
        professions: document.getElementById('taskProfessions').value.split(',').map(s => s.trim()).filter(Boolean),
        target_domains: selectedDomains,
        title: document.getElementById('taskTitle').value,
        question: document.getElementById('taskQuestion').value,
        context: document.getElementById('taskContext').value,
        available_resources: document.getElementById('taskResources').value,
        execution_mode: document.getElementById('taskExecutionMode').value,
        constraints: document.getElementById('taskConstraints').value.split(',').map(s => s.trim()).filter(Boolean),
        enable_uamie: document.getElementById('taskEnableUamie').checked,
        use_agents: document.getElementById('taskUseAgents').checked,
        use_domains: document.getElementById('taskUseDomains').checked,
        use_distributed: document.getElementById('taskUseDistributed').checked,
        ingest_knowledge: document.getElementById('taskIngestKnowledge').checked,
        enable_critique_loop: Boolean(document.getElementById('taskEnableCritiqueLoop')?.checked)
      };

      try {
        const res = await fetch('/v1/tasks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) {
          document.getElementById('reportContainer').innerHTML =
            '<div class="p-4 border border-red-900/60 bg-red-950/30 rounded text-xs text-red-300">' + esc(data.detail || 'Execution failed') + '</div>';
          return;
        }
        renderTaskReport(data);
        refreshTaskHistory();
      } catch (err) {
        document.getElementById('reportContainer').innerHTML =
          '<div class="p-4 border border-red-900/60 bg-red-950/30 rounded text-xs text-red-300">Request failed: ' + esc(err.message) + '</div>';
      } finally {
        btn.disabled = false;
        btn.textContent = 'Run Collaborative Task';
      }
    }

    function switchReportTab(tab) {
      activeReportTab = tab;
      ['overview', 'team', 'labs', 'audit'].forEach(t => {
        const el = document.getElementById('rtab-' + t);
        if (!el) return;
        el.className = t === tab
          ? 'px-3 py-1.5 rounded-[10px] text-xs font-medium bg-[#101827] border border-[#252F3D] text-[#F4F3EF] whitespace-nowrap shrink-0'
          : 'px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0';
      });
      if (activeReportData) renderActiveReportTab();
    }

    function renderTaskReport(data) {
      activeReportData = data;
      const container = document.getElementById('reportContainer');
      const rawPre = document.getElementById('reportRawJson');
      const metaLine = document.getElementById('reportMetaLine');
      const toggleBtn = document.getElementById('btnToggleRaw');
      const subTabs = document.getElementById('reportSubTabs');
      const docxBtn = document.getElementById('btnExportDocx');
      const pdfBtn = document.getElementById('btnExportPdf');
      const archiveBtn = document.getElementById('btnArchiveArtifact');
      const archivedLink = document.getElementById('btnDownloadArchivedArtifact');

      rawPre.textContent = JSON.stringify(data, null, 2);
      toggleBtn.classList.remove('hidden');

      const report = data.report;
      if (!report) {
        container.innerHTML = '<div class="text-xs text-[#929CAB]">' + esc(data.detail || data.message) + '</div>';
        return;
      }

      subTabs.classList.remove('hidden');
      docxBtn.classList.remove('hidden');
      pdfBtn.classList.remove('hidden');
      if (archiveBtn) archiveBtn.classList.remove('hidden');
      if (archivedLink) archivedLink.classList.add('hidden');
      docxBtn.href = '/v1/tasks/' + encodeURIComponent(report.task_id) + '/export/docx';
      pdfBtn.href = '/v1/tasks/' + encodeURIComponent(report.task_id) + '/export/pdf';

      metaLine.textContent =
        report.task_id +
        ' · ' + report.status.toUpperCase() +
        ' · Mode: ' + (report.execution_mode || 'mock') +
        ' · Agreement: ' + (report.comparison ? report.comparison.agreement_score : 0) +
        ' · ' + (report.human_review_status || 'UNVERIFIED');

      renderActiveReportTab();
    }

    function renderActiveReportTab() {
      const container = document.getElementById('reportContainer');
      const report = activeReportData?.report;
      if (!report) return;
      const u = report.uamie;
      let html = '<div class="space-y-6 text-sm">';

      if (activeReportTab === 'overview') {
        if (report.final_outcome) {
          const fo = report.final_outcome;
          const isVerifiedFinal = fo.status === 'VERIFIED_FINAL_OUTCOME';
          const isRevisions = fo.status === 'REVISIONS_REQUIRED';
          const cardBorder = isVerifiedFinal
            ? 'bg-emerald-950/30 border-emerald-400/50'
            : (isRevisions ? 'bg-red-950/20 border-red-500/40' : 'bg-emerald-950/20 border-emerald-500/30');
          const statusCls = isVerifiedFinal
            ? 'px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-300'
            : (isRevisions ? 'px-2 py-0.5 rounded bg-red-500/20 border border-red-400/40 text-red-300' : 'px-2 py-0.5 rounded bg-[#C8A96B]/15 border border-[#C8A96B]/35 text-[#C8A96B]');
          html += '<div class="p-4 rounded-[10px] border space-y-3 ' + cardBorder + '">';
          html += '<div class="flex flex-wrap items-center justify-between gap-2">';
          html += '<div class="text-xs font-semibold ' + (isVerifiedFinal ? 'text-emerald-300' : 'text-emerald-400') + '">Final Desired Outcome · Connected Node Synthesis</div>';
          html += '<div class="flex flex-wrap items-center gap-2"><span class="text-[11px] font-mono-tabular ' + statusCls + '">' + esc(fo.status) + '</span>';
          if (!isVerifiedFinal) {
            html += '<button id="btnFinalizeOutcome" onclick="finalizeActiveTask(\\'' + esc(report.task_id) + '\\')" class="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold">Verify &amp; Finalize Outcome</button>';
          }
          html += '<button onclick="traceActiveTaskOnTopology()" class="px-2.5 py-1 rounded cd-btn-gold text-[#030509] text-[11px] font-semibold">Trace Node Path ↗</button></div></div>';
          html += '<p class="text-xs text-[#D9E0E8] leading-relaxed">' + esc(fo.synthesized_solution) + '</p>';
          if (fo.connected_pipeline_stages && fo.connected_pipeline_stages.length) {
            html += '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">';
            fo.connected_pipeline_stages.forEach(st => {
              html += '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D]/80 text-[11px]"><div class="font-medium text-[#C8A96B] truncate">' + esc(st.stage) + '</div><div class="text-[#929CAB] font-mono-tabular mt-0.5 truncate">' + esc((st.nodes || []).join(' · ')) + '</div></div>';
            });
            html += '</div>';
          }
          if (fo.action_checklist && fo.action_checklist.length) {
            html += '<div class="pt-2 border-t border-emerald-900/40"><div class="text-[11px] font-medium text-[#D9E0E8] mb-1">Actionable Execution Checklist</div><ul class="list-disc list-inside text-xs text-[#D9E0E8] space-y-0.5">';
            fo.action_checklist.forEach(item => { html += '<li>' + esc(item) + '</li>'; });
            html += '</ul></div>';
          }
          html += '</div>';
        }

        html += '<div class="pb-5 border-b border-[#252F3D]/80">';
        html += '<div class="text-xs font-medium text-[#C8A96B] mb-1.5">Executive Summary</div>';
        html += '<p class="text-sm text-[#D9E0E8] leading-relaxed">' + esc(report.executive_summary) + '</p>';
        if (u) html += '<div class="text-xs text-[#929CAB] mt-2 font-mono-tabular">' + esc(u.engine_version) + ' · ' + esc(u.execution_label) + '</div>';
        html += '</div>';

        if (report.knowledge) {
          const isVerified = report.human_review_status === 'HUMAN_REVIEWED' || report.knowledge.verification_status === 'HUMAN_REVIEWED' || report.knowledge.verification_status === 'VERIFIED';
          html += '<div class="p-4 rounded-[10px] bg-[#030509] border ' + (isVerified ? 'border-emerald-700/60' : 'border-[#252F3D]') + ' flex flex-col sm:flex-row sm:items-center justify-between gap-3">';
          html += '<div class="text-xs"><span class="font-medium ' + (isVerified ? 'text-emerald-400' : 'text-[#D9E0E8]') + '">' + (isVerified ? 'Human Verification Gate Completed' : 'Verification Gate Pending') + '</span><div class="text-[#929CAB] font-mono-tabular mt-0.5">' + esc(report.knowledge.record_id) + ' · ' + report.knowledge.claims_count + ' claims · ' + esc(report.human_review_status || report.knowledge.verification_status) + '</div></div>';
          html += '<div class="flex flex-wrap items-center gap-2">';
          if (!isVerified) {
            html += '<button onclick="finalizeActiveTask(\\'' + esc(report.task_id) + '\\')" class="px-3.5 py-2 rounded-[10px] bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap">Finalize Outcome</button>';
          }
          html += '<button onclick="openRecordInVerification(\\'' + esc(report.knowledge.record_id) + '\\')" class="px-3.5 py-2 rounded-[10px] cd-btn-gold text-[#030509] text-xs font-semibold whitespace-nowrap">Review &amp; Verify Claims</button></div></div>';
        }

        if (report.critique_summary) {
          const cs = report.critique_summary;
          const converged = cs.status === 'converged' || cs.status === 'approved';
          html += '<div class="p-4 rounded-[10px] bg-[#030509] border border-[#252F3D] flex flex-col sm:flex-row sm:items-center justify-between gap-3">';
          html += '<div class="text-xs"><div class="font-medium ' + (converged ? 'text-emerald-400' : 'text-[#C8A96B]') + '">Autonomous Cross-Critique Consensus · ' + esc(cs.status) + '</div>';
          html += '<div class="text-[#929CAB] font-mono-tabular mt-0.5">' + esc(cs.session_id) + ' · score=' + esc(cs.final_consensus_score) + ' / ' + esc(cs.consensus_threshold) + ' · rounds=' + esc(cs.rounds_executed) + ' · blocking=' + esc(cs.blocking_issues_count) + '</div></div>';
          html += '<button onclick="switchView(\\'agents\\')" class="px-3.5 py-2 rounded-[10px] border border-[#C8A96B]/45 text-[#C8A96B] hover:bg-[#C8A96B]/10 text-xs font-semibold whitespace-nowrap shrink-0">Inspect in Multi-Agent Lab</button></div>';
        }

        if (report.model_results && report.model_results.length > 0) {
          html += '<div><div class="text-xs font-medium text-[#D9E0E8] mb-3">Independent Model Findings (' + report.model_results.length + ' Nodes)</div><div class="grid grid-cols-1 md:grid-cols-3 gap-4">';
          report.model_results.forEach(m => {
            html += '<div class="p-4 rounded-[10px] bg-[#030509] border border-[#252F3D] space-y-2">';
            html += '<div class="flex items-center justify-between gap-2 text-xs"><span class="font-semibold text-[#F4F3EF] truncate">' + esc(m.model_name) + '</span><span class="font-mono-tabular text-[#929CAB] shrink-0">' + (m.latency_ms ? Math.round(m.latency_ms) + 'ms' : '-') + '</span></div>';
            html += '<div class="text-xs text-[#929CAB] font-mono-tabular">' + esc(m.node_id) + ' · ' + esc(m.status) + '</div>';
            html += '<ul class="list-disc list-inside text-xs text-[#D9E0E8] space-y-1 pt-1">';
            (m.findings || []).slice(0, 3).forEach(f => { html += '<li>' + esc(f) + '</li>'; });
            html += '</ul>';
            if (m.risks && m.risks.length) html += '<div class="pt-2 border-t border-[#252F3D]/60 text-xs text-[#C8A96B]/90">Risk: ' + esc(m.risks[0]) + '</div>';
            html += '</div>';
          });
          html += '</div></div>';
        }

        if (report.comparison) {
          const common = report.comparison.common_findings || [];
          const conflicts = report.comparison.conflicts || [];
          html += '<div class="pt-4 border-t border-[#252F3D]/80">';
          html += '<div class="flex items-center justify-between mb-3"><span class="text-xs font-medium text-[#D9E0E8]">Cross-Model Comparison Engine</span><span class="text-xs font-mono-tabular text-[#C8A96B]">Agreement Score: ' + report.comparison.agreement_score + '</span></div>';
          html += '<div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">';
          html += '<div class="p-4 rounded-[10px] bg-[#030509] border border-[#252F3D] space-y-2"><div class="font-semibold text-emerald-400">Shared Agreements (' + common.length + ')</div>' + (common.length ? '<ul class="list-disc list-inside text-[#D9E0E8] space-y-1">' + common.slice(0, 4).map(c => '<li>' + esc(c) + '</li>').join('') + '</ul>' : '<p class="text-[#929CAB]">Models approached the task from distinct perspectives.</p>') + '</div>';
          html += '<div class="p-4 rounded-[10px] bg-[#030509] border border-[#252F3D] space-y-2"><div class="font-semibold text-[#C8A96B]">Disagreements & Open Tensions (' + conflicts.length + ')</div>' + (conflicts.length ? '<ul class="list-disc list-inside text-[#D9E0E8] space-y-1">' + conflicts.slice(0, 4).map(c => '<li>' + esc(c) + '</li>').join('') + '</ul>' : '<p class="text-[#929CAB]">No direct contradictions flagged.</p>') + '</div></div></div>';
        }
      }

      if (activeReportTab === 'team') {
        if (!u) {
          html += '<div class="text-xs text-[#929CAB] py-8">UAMIE v1.0 engine was disabled for this task.</div>';
        } else {
          html += '<div><div class="text-xs font-medium text-[#C8A96B] mb-3">Central Intelligence Office Coordination</div><div class="border border-[#252F3D] rounded-[10px] overflow-hidden"><table class="w-full text-left text-xs"><thead class="bg-[#080F1D] text-[#929CAB]"><tr><th class="py-2.5 px-3 font-medium">Role</th><th class="py-2.5 px-3 font-medium">Assigned To</th><th class="py-2.5 px-3 font-medium">Scope</th></tr></thead><tbody class="divide-y divide-[#252F3D]/70">';
          (u.central_intelligence_office || []).forEach(c => {
            html += '<tr class="bg-[#030509]"><td class="py-2.5 px-3 font-medium text-[#D9E0E8]">' + esc(c.office_role) + '</td><td class="py-2.5 px-3 font-mono-tabular text-[#C8A96B]">' + esc(c.assigned_to) + '</td><td class="py-2.5 px-3 text-[#929CAB]">' + esc(c.coordination_scope) + '</td></tr>';
          });
          html += '</tbody></table></div></div>';

          html += '<div class="pt-4 border-t border-[#252F3D]/80"><div class="text-xs font-medium text-[#D9E0E8] mb-3">Dynamic Professional Team Matrix (' + u.professional_team.length + ' Registered Nodes)</div><div class="grid grid-cols-1 md:grid-cols-2 gap-3">';
          u.professional_team.forEach(p => {
            html += '<div class="p-4 rounded-[10px] bg-[#030509] border border-[#252F3D] text-xs space-y-2"><div class="flex items-center justify-between gap-2"><span class="font-semibold text-[#F4F3EF]">' + esc(p.profession) + '</span><span class="font-mono-tabular text-emerald-400">' + esc(p.node_id) + '</span></div><div class="text-[#929CAB]">' + esc(p.department) + '</div><p class="text-[#D9E0E8]">' + esc(p.primary_specialization) + '</p></div>';
          });
          html += '</div></div>';
        }
      }

      if (activeReportTab === 'labs') {
        if (!u) {
          html += '<div class="text-xs text-[#929CAB] py-8">UAMIE v1.0 engine was disabled for this task.</div>';
        } else {
          if (u.scenarios && u.scenarios.length) {
            html += '<div><div class="text-xs font-medium text-[#C8A96B] mb-3">Scenario Development A–D Comparison</div><div class="grid grid-cols-1 sm:grid-cols-2 gap-3">';
            u.scenarios.forEach(sc => {
              html += '<div class="p-3 rounded bg-[#030509] border border-[#252F3D] space-y-2 text-xs"><div class="flex items-center justify-between"><span class="font-semibold text-[#F4F3EF]">' + esc(sc.tier) + '</span><span class="font-mono-tabular text-[#929CAB]">' + esc(sc.complexity) + '</span></div><div class="text-[#D9E0E8] font-medium">' + esc(sc.title) + '</div><p class="text-[#929CAB]">' + esc(sc.summary) + '</p></div>';
            });
            html += '</div></div>';
          }
          html += '<div class="pt-4 border-t border-[#252F3D]/80"><div class="text-xs font-medium text-[#D9E0E8] mb-3">Innovation Lab (' + (u.innovation_lab || []).length + ')</div><div class="grid grid-cols-1 md:grid-cols-2 gap-3">';
          (u.innovation_lab || []).forEach(inv => {
            html += '<div class="p-4 rounded-[10px] bg-[#030509] border border-[#252F3D] text-xs space-y-1.5"><div class="flex items-center justify-between"><span class="font-semibold text-[#F4F3EF]">' + esc(inv.innovation_name) + '</span><span class="font-mono-tabular text-[#C8A96B]">' + esc(inv.feasibility) + '</span></div><p class="text-[#D9E0E8]">' + esc(inv.concept) + '</p></div>';
          });
          html += '</div></div>';
        }
      }

      if (activeReportTab === 'audit') {
        if (report.decision_log && report.decision_log.length > 0) {
          html += '<div><div class="flex flex-wrap items-center justify-between gap-2 mb-3"><span class="text-xs font-medium text-[#D9E0E8]">Transparent Decision Trail & UICP Handoffs (' + (report.uicp_trace ? report.uicp_trace.length : 0) + ' envelopes)</span>' + (report.reproducibility ? '<span class="text-xs text-[#929CAB] font-mono-tabular">SHA-256: ' + esc(report.reproducibility.input_hash) + '</span>' : '') + '</div>';
          html += '<div class="border border-[#252F3D] rounded-[10px] overflow-hidden max-h-72 overflow-y-auto"><table class="w-full text-left text-xs"><tbody class="divide-y divide-[#252F3D]/70">';
          report.decision_log.forEach(entry => {
            html += '<tr class="bg-[#030509]"><td class="py-2 px-3 font-mono-tabular text-[#929CAB] w-10">' + entry.step + '</td><td class="py-2 px-3 font-mono-tabular text-[#C8A96B] whitespace-nowrap">' + esc(entry.actor_node_id) + '</td><td class="py-2 px-3 text-[#D9E0E8]">' + esc(entry.detail) + '</td></tr>';
          });
          html += '</tbody></table></div></div>';
        }
      }

      html += '</div>';
      container.innerHTML = html;
    }

    function toggleRawReport() {
      const container = document.getElementById('reportContainer');
      const rawPre = document.getElementById('reportRawJson');
      const btn = document.getElementById('btnToggleRaw');
      if (rawPre.classList.contains('hidden')) {
        rawPre.classList.remove('hidden');
        container.classList.add('hidden');
        btn.textContent = 'Formatted View';
      } else {
        rawPre.classList.add('hidden');
        container.classList.remove('hidden');
        btn.textContent = 'View JSON';
      }
    }

    function openRecordInVerification(recordId) {
      selectedKnowledgeId = recordId;
      switchView('verification');
    }

    function traceActiveTaskOnTopology() {
      const report = activeReportData?.report;
      if (!report || !report.reproducibility) return;
      tracedTaskContext = {
        task_id: report.task_id,
        title: report.title,
        nodes: new Set(report.reproducibility.participating_nodes || []),
        edges: new Set(report.reproducibility.connections_traversed || [])
      };
      switchView('network');
    }

    function clearTopologyTrace() {
      tracedTaskContext = null;
      selectedTopologyNodeId = null;
      const box = document.getElementById('selectedNodeInspector');
      if (box) box.classList.add('hidden');
      renderNetworkViews();
    }

    async function finalizeActiveTask(taskId) {
      const btn = document.getElementById('btnFinalizeOutcome');
      if (btn) { btn.disabled = true; btn.textContent = 'Finalizing...'; }
      try {
        const res = await fetch('/v1/tasks/' + encodeURIComponent(taskId) + '/finalize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'HUMAN_REVIEWED', reviewer_node_id: 'human-expert-001', review_notes: 'Verified via Control Center' })
        });
        if (res.ok) {
          renderTaskReport(await res.json());
          refreshTaskHistory();
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function archiveActiveTaskArtifact() {
      const report = activeReportData?.report;
      if (!report) return;
      const btn = document.getElementById('btnArchiveArtifact');
      const link = document.getElementById('btnDownloadArchivedArtifact');
      if (btn) { btn.disabled = true; btn.textContent = 'Persisting...'; }
      try {
        const res = await fetch('/v1/tasks/' + encodeURIComponent(report.task_id) + '/artifacts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ format: 'pdf' })
        });
        if (res.ok && link) {
          const art = await res.json();
          link.href = '/v1/artifacts/' + encodeURIComponent(art.artifact_id) + '/download';
          link.textContent = 'Saved (' + esc(art.storage_backend) + ') ↗';
          link.classList.remove('hidden');
        }
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Persist Artifact'; }
      }
    }

    // ---------- VIEW 2: INTERACTIVE NODE MESH ----------
    async function wireAllIuinNodes() {
      const res = await fetch('/v1/network/wire-all', { method: 'POST' });
      if (res.ok) await refreshNetwork();
    }

    function inspectNetworkNode(nodeId) {
      selectedTopologyNodeId = nodeId;
      const node = (networkCache.nodes || []).find(n => n.node_id === nodeId);
      const box = document.getElementById('selectedNodeInspector');
      if (!node || !box) return;
      const conns = (networkCache.connections || []).filter(c => c.source_node_id === nodeId || c.target_node_id === nodeId);
      box.classList.remove('hidden');
      let html = '<div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#252F3D]">';
      html += '<div><span class="font-semibold text-[#F4F3EF]">' + esc(node.name) + '</span> <span class="font-mono-tabular text-[#C8A96B] ml-2">' + esc(node.node_id) + '</span></div>';
      html += '<button onclick="setConnSourceFromInspector(\\'' + esc(node.node_id) + '\\')" class="px-2.5 py-1 rounded bg-[#101827] hover:bg-[#252F3D] text-[#D9E0E8] text-[11px]">Use as Link Source</button></div>';
      html += '<div class="text-[#D9E0E8]">' + esc(node.description) + '</div>';
      html += '<div class="text-[#929CAB] font-mono-tabular">Type: ' + esc(node.node_type) + ' · Connected Links: ' + conns.length + '</div>';
      if (conns.length) {
        html += '<div class="flex flex-wrap gap-1.5 pt-1">' + conns.slice(0, 12).map(c => {
          const arrow = c.source_node_id === nodeId ? '→ ' + c.target_node_id : '← ' + c.source_node_id;
          return '<span class="px-2 py-0.5 rounded bg-[#101827] border border-[#252F3D] font-mono-tabular text-[11px] text-[#D9E0E8]">' + esc(arrow) + ' (' + esc(c.relation_type) + ')</span>';
        }).join('') + '</div>';
      }
      box.innerHTML = html;
      renderNetworkViews();
    }

    function setConnSourceFromInspector(nodeId) {
      const sel = document.getElementById('connSource');
      if (sel) sel.value = nodeId;
    }

    async function refreshNetwork() {
      try {
        const res = await fetch('/v1/network');
        networkCache = await res.json();
        renderNetworkViews();
      } catch (err) { console.error(err); }
    }

    function toggleNodePanel() {
      document.getElementById('registerNodePanel').classList.toggle('hidden');
    }

    async function submitRegisterNode(e) {
      e.preventDefault();
      const body = {
        name: document.getElementById('regNodeName').value,
        node_type: document.getElementById('regNodeType').value,
        description: document.getElementById('regNodeDesc').value,
        capabilities: document.getElementById('regNodeCaps').value.split(',').map(s => s.trim()).filter(Boolean)
      };
      const res = await fetch('/v1/nodes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.ok) { toggleNodePanel(); refreshNetwork(); }
    }

    async function submitConnectNodes(e) {
      e.preventDefault();
      const source_node_id = document.getElementById('connSource').value;
      const target_node_id = document.getElementById('connTarget').value;
      const relation_type = document.getElementById('connRelation').value;
      if (source_node_id === target_node_id) return;
      const res = await fetch('/v1/connections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source_node_id, target_node_id, relation_type }) });
      if (res.ok) refreshNetwork();
    }

    async function deleteConnection(connId) {
      const res = await fetch('/v1/connections/' + encodeURIComponent(connId), { method: 'DELETE' });
      if (res.ok) refreshNetwork();
    }

    async function pingNodeHeartbeat(nodeId) {
      const res = await fetch('/v1/nodes/' + encodeURIComponent(nodeId) + '/heartbeat', { method: 'POST' });
      if (res.ok) refreshNetwork();
    }

    async function toggleNodeLifecycle(nodeId, currentStatus) {
      const nextStatus = currentStatus === 'active' ? 'suspended' : 'active';
      const res = await fetch('/v1/nodes/' + encodeURIComponent(nodeId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus, actor_id: 'human-expert-001' })
      });
      if (res.ok) refreshNetwork();
    }

    function renderNetworkViews() {
      const filter = document.getElementById('nodeTypeFilter').value;
      const allNodes = networkCache.nodes || [];
      const allConns = networkCache.connections || [];
      const filteredNodes = filter === 'all' ? allNodes : allNodes.filter(n => n.node_type === filter);

      document.getElementById('graphStatsText').textContent = allNodes.length + ' nodes · ' + allConns.length + ' active UICP links';
      document.getElementById('nodeDirectoryCount').textContent = filteredNodes.length + ' nodes';

      const srcSel = document.getElementById('connSource');
      const tgtSel = document.getElementById('connTarget');
      const prevSrc = srcSel.value;
      const prevTgt = tgtSel.value;
      const optHtml = allNodes.map(n => '<option value="' + esc(n.node_id) + '">' + esc(n.name) + ' (' + esc(n.node_type) + ')</option>').join('');
      srcSel.innerHTML = optHtml;
      tgtSel.innerHTML = optHtml;
      if (prevSrc) srcSel.value = prevSrc;
      if (prevTgt) tgtSel.value = prevTgt;
      else if (allNodes.length > 1) tgtSel.selectedIndex = 1;

      document.getElementById('connectionsList').innerHTML = allConns.map(c =>
        '<div class="py-2 px-2.5 rounded bg-[#030509] border border-[#252F3D]/80 flex items-center justify-between gap-2">' +
          '<div class="min-w-0"><div class="font-mono-tabular text-[#D9E0E8] truncate">' + esc(c.source_node_id) + ' → ' + esc(c.target_node_id) + '</div>' +
          '<div class="text-[#929CAB] truncate">' + esc(c.relation_type) + ' · ' + esc(c.protocol) + '</div></div>' +
          '<button onclick="deleteConnection(\\'' + esc(c.connection_id) + '\\')" class="text-[#929CAB] hover:text-red-400 shrink-0">Remove</button>' +
        '</div>'
      ).join('') || '<div class="text-[#929CAB]">No active connections.</div>';

      document.getElementById('nodeTableBody').innerHTML = filteredNodes.map(n => {
        const statusColor = n.status === 'active' ? 'text-emerald-400' : (n.status === 'suspended' ? 'text-[#C8A96B]' : 'text-red-400');
        const toggleLabel = n.status === 'active' ? 'Suspend' : 'Activate';
        return '<tr class="hover:bg-[#101827]/70">' +
          '<td class="py-3 px-4"><div class="font-medium text-[#F4F3EF]">' + esc(n.name) + '</div><div class="font-mono-tabular text-[#929CAB]">' + esc(n.node_id) + '</div></td>' +
          '<td class="py-3 px-4 font-mono-tabular text-[#D9E0E8]">' + esc(n.node_type) + '</td>' +
          '<td class="py-3 px-4 text-[#929CAB]">' + esc((n.capabilities || []).join(' · ')) + '</td>' +
          '<td class="py-3 px-4 font-mono-tabular ' + statusColor + '">' + esc(n.status) + '</td>' +
          '<td class="py-3 px-4 text-right space-x-3 whitespace-nowrap">' +
            '<button onclick="pingNodeHeartbeat(\\'' + esc(n.node_id) + '\\')" class="text-[#C8A96B] hover:underline">Ping</button>' +
            '<button onclick="toggleNodeLifecycle(\\'' + esc(n.node_id) + '\\', \\'' + esc(n.status) + '\\')" class="text-[#D9E0E8] hover:text-[#F4F3EF] hover:underline">' + toggleLabel + '</button>' +
          '</td></tr>';
      }).join('');

      const traceBanner = document.getElementById('topologyTraceBanner');
      const traceText = document.getElementById('topologyTraceText');
      if (tracedTaskContext && traceBanner && traceText) {
        traceBanner.classList.remove('hidden');
        traceText.textContent = 'Tracing ' + tracedTaskContext.task_id + ' (' + tracedTaskContext.title + ')';
      } else if (traceBanner) {
        traceBanner.classList.add('hidden');
      }

      const graphNodes = filteredNodes;
      const graphIds = new Set(graphNodes.map(n => n.node_id));
      const width = 860, height = 540, cx = width / 2, cy = height / 2;
      const pos = {};
      const deptNodes = graphNodes.filter(n => n.node_id.startsWith('dept-'));
      const coreNodes = graphNodes.filter(n => !n.node_id.startsWith('dept-') && n.node_type !== 'domain');
      const domainNodes = graphNodes.filter(n => n.node_type === 'domain' && !n.node_id.startsWith('dept-'));

      if (coreNodes.length > 0 && domainNodes.length > 0) {
        deptNodes.forEach((n, i) => { const a = (2 * Math.PI * i) / Math.max(deptNodes.length, 1) - Math.PI / 2; pos[n.node_id] = { x: cx + 62 * Math.cos(a), y: cy + 62 * Math.sin(a) }; });
        coreNodes.forEach((n, i) => { const a = (2 * Math.PI * i) / coreNodes.length - Math.PI / 2; pos[n.node_id] = { x: cx + 145 * Math.cos(a), y: cy + 145 * Math.sin(a) }; });
        domainNodes.forEach((n, i) => { const a = (2 * Math.PI * i) / domainNodes.length - Math.PI / 2; pos[n.node_id] = { x: cx + 235 * Math.cos(a), y: cy + 235 * Math.sin(a) }; });
      } else {
        graphNodes.forEach((n, i) => { const a = (2 * Math.PI * i) / Math.max(graphNodes.length, 1) - Math.PI / 2; pos[n.node_id] = { x: cx + 200 * Math.cos(a), y: cy + 200 * Math.sin(a) }; });
      }

      const neighborSet = new Set();
      if (selectedTopologyNodeId) {
        neighborSet.add(selectedTopologyNodeId);
        allConns.forEach(c => {
          if (c.source_node_id === selectedTopologyNodeId) neighborSet.add(c.target_node_id);
          if (c.target_node_id === selectedTopologyNodeId) neighborSet.add(c.source_node_id);
        });
      }

      const typeColors = { ai_model:'#C8A96B', ai_agent:'#60a5fa', human:'#34d399', research:'#a78bfa', tool:'#AAB7C8', compute:'#fb7185', domain:'#2dd4bf', knowledge:'#F4F3EF', verification:'#10b981' };
      let svg = '<svg viewBox="0 0 ' + width + ' ' + height + '" class="w-full h-auto min-w-[680px]">';
      allConns.forEach(c => {
        if (graphIds.has(c.source_node_id) && graphIds.has(c.target_node_id)) {
          const p1 = pos[c.source_node_id], p2 = pos[c.target_node_id];
          const edgeKey = c.source_node_id + ' -> ' + c.target_node_id;
          const isTraced = tracedTaskContext && tracedTaskContext.edges.has(edgeKey);
          const isSelectedEdge = selectedTopologyNodeId && (c.source_node_id === selectedTopologyNodeId || c.target_node_id === selectedTopologyNodeId);
          const active = isTraced || isSelectedEdge;
          const stroke = active ? '#C8A96B' : '#252F3D';
          const sw = active ? '2' : '1';
          const op = (tracedTaskContext || selectedTopologyNodeId) ? (active ? '0.95' : '0.16') : '0.65';
          svg += '<line x1="' + p1.x.toFixed(1) + '" y1="' + p1.y.toFixed(1) + '" x2="' + p2.x.toFixed(1) + '" y2="' + p2.y.toFixed(1) + '" stroke="' + stroke + '" stroke-width="' + sw + '" stroke-opacity="' + op + '" />';
        }
      });
      graphNodes.forEach(n => {
        const p = pos[n.node_id];
        const color = typeColors[n.node_type] || '#D9E0E8';
        const isFocus = (tracedTaskContext && tracedTaskContext.nodes.has(n.node_id)) || (selectedTopologyNodeId && neighborSet.has(n.node_id));
        const nodeOpacity = (tracedTaskContext || selectedTopologyNodeId) ? (isFocus ? '1' : '0.28') : '1';
        const rOuter = n.node_id === 'final-outcome-001' ? 11 : 8;
        svg += '<g onclick="inspectNetworkNode(\\'' + esc(n.node_id) + '\\')" style="cursor:pointer" opacity="' + nodeOpacity + '"><title>' + esc(n.name) + '</title>';
        if (selectedTopologyNodeId === n.node_id || (tracedTaskContext && tracedTaskContext.nodes.has(n.node_id))) {
          svg += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + (rOuter + 4) + '" fill="none" stroke="#C8A96B" stroke-width="1.5" />';
        }
        svg += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + rOuter + '" fill="#030509" stroke="' + color + '" stroke-width="2" />';
        svg += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="3" fill="' + color + '" />';
        const labelY = p.y > cy ? p.y + 18 : p.y - 13;
        const shortId = n.node_id.replace('domain-', 'dom-').replace('dept-', 'dept:').replace('-001', '');
        svg += '<text x="' + p.x.toFixed(1) + '" y="' + labelY.toFixed(1) + '" text-anchor="middle" fill="#D9E0E8" font-size="8" font-family="IBM Plex Mono, monospace">' + esc(shortId) + '</text></g>';
      });
      svg += '</svg>';
      document.getElementById('networkSvgContainer').innerHTML = svg;
    }

    // ---------- VIEW 3: INTERACTIVE KNOWLEDGE GRAPH & VECTOR RAG ----------
    async function refreshKnowledgeGraphView() {
      try {
        const res = await fetch('/v1/knowledge/neo4j/graph');
        const g = await res.json();
        kgCache = {
          nodes: g.nodes || [],
          edges: g.edges || [],
          source: g.source || 'local'
        };
        renderKgGraph();
      } catch (err) { console.error(err); }
    }

    function clearKgFocus() {
      selectedKgNode = null;
      const ins = document.getElementById('kgSelectedInspector');
      if (ins) ins.classList.add('hidden');
      renderKgGraph();
    }

    function inspectKgNode(nodeId) {
      selectedKgNode = nodeId;
      const ins = document.getElementById('kgSelectedInspector');
      if (!ins) return;
      const node = (kgCache.nodes || []).find(n => (n.id || n.node_id) === nodeId) || { id: nodeId, label: nodeId };
      const relEdges = (kgCache.edges || []).filter(e => e.source === nodeId || e.target === nodeId);
      ins.classList.remove('hidden');
      ins.innerHTML =
        '<div class="flex items-center justify-between border-b border-[#252F3D] pb-2"><span class="font-semibold text-[#C8A96B]">' + esc(node.label || node.id) + '</span><span class="font-mono-tabular text-[#929CAB]">' + esc(node.kind || 'entity') + '</span></div>' +
        '<div class="text-[#D9E0E8]">Connected Relationships (' + relEdges.length + '):</div>' +
        '<div class="flex flex-wrap gap-1.5">' + (relEdges.length ? relEdges.slice(0, 12).map(e =>
          '<span class="px-2 py-0.5 rounded bg-[#101827] border border-[#252F3D] font-mono-tabular text-[11px] text-[#D9E0E8]">' + esc(e.source + ' [' + (e.relation || e.label || 'linked') + '] ' + e.target) + '</span>'
        ).join('') : '<span class="text-[#929CAB]">No linked triples yet.</span>') + '</div>';
      renderKgGraph();
    }

    function renderKgGraph() {
      const nodes = (kgCache.nodes || []).slice(0, 32);
      const edges = kgCache.edges || [];
      const lineageCount = edges.filter(e => e.relation === 'SUPPORTS' || e.relation === 'CONTRADICTS' || e.relation === 'SUPERSEDES').length;
      const meta = document.getElementById('kgGraphMeta');
      if (meta) meta.textContent = nodes.length + ' entities · ' + edges.length + ' edges (' + lineageCount + ' claim lineage) · source: ' + (kgCache.source || 'local');

      const box = document.getElementById('kgSvgContainer');
      if (!nodes.length) {
        box.innerHTML = '<div class="py-16 text-center text-xs text-[#929CAB]">Knowledge graph is empty. Run a Collaborative Research task or ingest a document on the right.</div>';
        return;
      }

      const w = 780, h = 420, cx = w / 2, cy = h / 2;
      const pos = {};
      nodes.forEach((n, i) => {
        const nid = n.id || n.node_id || ('n-' + i);
        const a = (2 * Math.PI * i) / nodes.length - Math.PI / 2;
        const r = i % 2 === 0 ? 150 : 95;
        pos[nid] = { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), node: n, id: nid };
      });

      const edgeColor = (rel) => {
        if (rel === 'SUPPORTS') return '#10b981';
        if (rel === 'CONTRADICTS') return '#f43f5e';
        if (rel === 'SUPERSEDES') return '#C8A96B';
        return '#315D91';
      };

      let svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" class="w-full h-auto min-w-[600px]">';
      edges.forEach(e => {
        const p1 = pos[e.source], p2 = pos[e.target];
        if (!p1 || !p2) return;
        const rel = e.relation || e.label || '';
        const isLineage = rel === 'SUPPORTS' || rel === 'CONTRADICTS' || rel === 'SUPERSEDES';
        const isSel = selectedKgNode && (e.source === selectedKgNode || e.target === selectedKgNode);
        const op = selectedKgNode ? (isSel ? '0.98' : '0.15') : (isLineage ? '0.85' : '0.55');
        const stroke = isSel && !isLineage ? '#C8A96B' : edgeColor(rel);
        const dash = rel === 'CONTRADICTS' ? ' stroke-dasharray="4 2"' : '';
        svg += '<line x1="' + p1.x.toFixed(1) + '" y1="' + p1.y.toFixed(1) + '" x2="' + p2.x.toFixed(1) + '" y2="' + p2.y.toFixed(1) + '" stroke="' + stroke + '" stroke-width="' + ((isSel || isLineage) ? '2' : '1.2') + '" stroke-opacity="' + op + '"' + dash + ' />';
      });
      Object.values(pos).forEach(p => {
        const isSel = selectedKgNode === p.id;
        const kind = p.node.type || p.node.kind || 'entity';
        const col = kind === 'domain' ? '#2dd4bf' : (kind === 'scholarly_source' ? '#6550A0' : (kind === 'claim' ? '#C8A96B' : '#AAB7C8'));
        const verTag = p.node.version ? (' (v' + p.node.version + ')') : '';
        svg += '<g onclick="inspectKgNode(\\'' + esc(p.id) + '\\')" style="cursor:pointer">';
        if (isSel) svg += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="13" fill="none" stroke="#C8A96B" stroke-width="1.5" />';
        svg += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="8" fill="#030509" stroke="' + col + '" stroke-width="2" />';
        svg += '<text x="' + p.x.toFixed(1) + '" y="' + (p.y + 18).toFixed(1) + '" text-anchor="middle" fill="#D9E0E8" font-size="8" font-family="IBM Plex Mono, monospace">' + esc(String(p.node.label || p.id).slice(0, 16) + verTag) + '</text></g>';
      });
      svg += '</svg>';
      box.innerHTML = svg;
    }

    async function runKgSemanticSearch() {
      const q = document.getElementById('kgSemanticInput').value.trim();
      const mode = document.getElementById('kgSearchMode')?.value || 'semantic';
      const box = document.getElementById('kgSemanticResults');
      if (!q) return;
      const endpoint = mode === 'hybrid'
        ? '/v1/knowledge/hybrid?q=' + encodeURIComponent(q) + '&top_k=5'
        : '/v1/knowledge/semantic?q=' + encodeURIComponent(q) + '&top_k=5';
      const res = await fetch(endpoint);
      const data = await res.json();
      const hits = mode === 'hybrid' ? (data.hits || []) : (Array.isArray(data) ? data : []);
      box.innerHTML = (Array.isArray(hits) && hits.length) ? hits.map(h => {
        const scoreLabel = mode === 'hybrid'
          ? ('hybrid=' + esc(h.hybrid_score) + ' · sim=' + esc(h.similarity_score) + ' · bm25=' + esc(h.bm25_score))
          : ('sim=' + esc(h.similarity_score));
        return '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D] space-y-1">' +
          '<div class="flex justify-between gap-2 font-mono-tabular"><span class="text-[#F4F3EF] truncate">' + esc(h.record?.title || h.record_id) + '</span><span class="text-[#C8A96B] shrink-0">' + scoreLabel + '</span></div>' +
          '<div class="text-[#929CAB] truncate">' + esc(h.snippet || h.record?.content || '') + '</div></div>';
      }).join('') : '<div class="text-[#929CAB]">No RAG hits found.</div>';
    }

    async function ingestKgDocument() {
      const title = document.getElementById('kgIngestTitle').value.trim() || 'Uploaded Research Brief';
      const domain = document.getElementById('kgIngestDomain').value.trim() || 'general';
      const text = document.getElementById('kgIngestText').value.trim();
      const st = document.getElementById('kgIngestStatus');
      if (text.length < 10) return;
      const res = await fetch('/v1/knowledge/ingest-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, domain, text })
      });
      const data = await res.json();
      if (st) {
        st.classList.remove('hidden');
        st.textContent = res.ok ? ('Indexed ' + (data.chunks_created || 1) + ' vector chunks') : (data.detail || 'Ingestion failed');
      }
      if (res.ok) refreshKnowledgeGraphView();
    }

    // ---------- VIEW 4: EXPERT VERIFICATION & MULTI-SOURCE NLI ----------
    async function runMultiSourceNliLab() {
      const claim = document.getElementById('multiNliClaim').value.trim();
      const sources = [
        { source_id: 'src-1', source_uri: document.getElementById('multiNliUri1').value.trim() || null, evidence_text: document.getElementById('multiNliEv1').value.trim() },
        { source_id: 'src-2', source_uri: document.getElementById('multiNliUri2').value.trim() || null, evidence_text: document.getElementById('multiNliEv2').value.trim() }
      ].filter(s => s.evidence_text || s.source_uri);
      const out = document.getElementById('multiNliOutput');
      out.classList.remove('hidden');
      out.textContent = 'Running multi-source NLI & citation quality scoring...';
      try {
        const res = await fetch('/v1/verification/nli/multi', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ claim_text: claim, sources, verify_citations: false })
        });
        const d = await res.json();
        if (!res.ok) { out.textContent = 'Error: ' + (d.detail || 'failed'); return; }
        const badgeColor = d.consensus_label === 'entailed' ? 'text-emerald-400' : (d.consensus_label === 'contradicted' ? 'text-red-400' : 'text-[#C8A96B]');
        out.innerHTML =
          '<div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#252F3D]">' +
            '<span class="font-semibold ' + badgeColor + '">Consensus: ' + esc(d.consensus_label.toUpperCase()) + ' (' + Math.round((d.aggregate_confidence || 0) * 100) + '%) → ' + esc(d.recommended_status) + '</span>' +
            '<span class="font-mono-tabular text-[#929CAB]">Avg Citation Quality: ' + esc(d.average_citation_quality) + ' (' + esc(d.multi_id || d.verification_id) + ')</span>' +
          '</div>' +
          '<div class="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">' +
            (d.source_verdicts || []).map(v =>
              '<div class="p-2.5 rounded bg-[#101827] border border-[#252F3D] space-y-1">' +
                '<div class="flex justify-between font-mono-tabular"><span class="text-[#F4F3EF]">' + esc(v.source_id) + ' · ' + esc(v.label) + '</span><span class="text-[#C8A96B]">CQ=' + esc(v.citation_quality?.overall_score) + '</span></div>' +
                '<div class="text-[#929CAB] truncate">' + esc(v.source_uri || 'inline evidence') + '</div>' +
                '<div class="text-[#D9E0E8]">' + esc(v.rationale) + '</div>' +
              '</div>'
            ).join('') +
          '</div>';
      } catch (err) {
        out.textContent = 'Multi-source NLI failed: ' + err.message;
      }
    }

    function renderScholarlyRefCard(ref) {
      const authors = Array.isArray(ref.authors) && ref.authors.length ? ref.authors.slice(0, 4).join(', ') : 'Unknown authors';
      const idLabel = ref.doi ? ('DOI: ' + ref.doi) : (ref.arxiv_id ? ('arXiv: ' + ref.arxiv_id) : ref.identifier);
      const citeStr = (ref.citation_count !== null && ref.citation_count !== undefined) ? (' · citations=' + ref.citation_count) : '';
      return '<div class="p-3 rounded bg-[#101827] border border-[#252F3D] space-y-1">' +
        '<div class="flex flex-wrap items-center justify-between gap-2">' +
          '<span class="font-semibold text-[#F4F3EF]">' + esc(ref.title || idLabel) + '</span>' +
          '<span class="font-mono-tabular text-[11px] ' + (ref.reachable ? 'text-emerald-400' : 'text-[#C8A96B]') + '">' + esc(ref.provider.toUpperCase()) + ' · ' + esc(idLabel) + esc(citeStr) + '</span>' +
        '</div>' +
        '<div class="text-[#929CAB]">' + esc(authors) + (ref.venue ? ' · ' + esc(ref.venue) : '') + '</div>' +
        (ref.abstract ? '<div class="text-[#D9E0E8] leading-relaxed">' + esc(ref.abstract.slice(0, 280)) + (ref.abstract.length > 280 ? '...' : '') + '</div>' : '') +
        (ref.error ? '<div class="text-rose-400 font-mono-tabular">' + esc(ref.error) + '</div>' : '') +
      '</div>';
    }

    async function resolveScholarlyIdentifierUi() {
      const identifier = (document.getElementById('scholarlyIdentifierInput')?.value || '').trim();
      const out = document.getElementById('scholarlyGroundingOutput');
      if (!out) return;
      out.classList.remove('hidden');
      if (!identifier) {
        out.textContent = 'Enter a DOI (e.g. 10.1038/nature12373) or arXiv ID (e.g. 1706.03762) to resolve.';
        return;
      }
      out.textContent = 'Resolving scholarly metadata...';
      try {
        const res = await fetch('/v1/verification/scholarly/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier })
        });
        const data = await res.json();
        if (!res.ok) { out.textContent = 'Error: ' + (data.detail || 'Resolution failed'); return; }
        out.innerHTML = renderScholarlyRefCard(data);
      } catch (err) {
        out.textContent = 'Scholarly resolve failed: ' + err.message;
      }
    }

    async function searchScholarlyLiteratureUi() {
      const q = (document.getElementById('scholarlyClaimInput')?.value || '').trim();
      const providers = (document.getElementById('scholarlyProviderSelect')?.value || 'crossref,arxiv');
      const out = document.getElementById('scholarlyGroundingOutput');
      if (!out) return;
      out.classList.remove('hidden');
      if (!q) { out.textContent = 'Enter a query or claim to search.'; return; }
      out.textContent = 'Searching Crossref & arXiv literature...';
      try {
        const res = await fetch('/v1/verification/scholarly/search?q=' + encodeURIComponent(q) + '&providers=' + encodeURIComponent(providers) + '&limit=4');
        const data = await res.json();
        if (!res.ok) { out.textContent = 'Error: ' + (data.detail || 'Search failed'); return; }
        const refs = data.results || [];
        out.innerHTML = refs.length
          ? '<div class="font-mono-tabular text-[#929CAB] pb-1">Found ' + refs.length + ' scholarly references</div>' + refs.map(renderScholarlyRefCard).join('')
          : '<div class="text-[#929CAB]">No scholarly hits returned for query.</div>';
      } catch (err) {
        out.textContent = 'Scholarly search failed: ' + err.message;
      }
    }

    async function runScholarlyGroundingUi() {
      const claim = (document.getElementById('scholarlyClaimInput')?.value || '').trim();
      const identifier = (document.getElementById('scholarlyIdentifierInput')?.value || '').trim();
      const providers = (document.getElementById('scholarlyProviderSelect')?.value || 'crossref,arxiv').split(',').filter(Boolean);
      const out = document.getElementById('scholarlyGroundingOutput');
      if (!out) return;
      out.classList.remove('hidden');
      if (claim.length < 3) { out.textContent = 'Enter a claim (>= 3 chars) to ground.'; return; }
      out.textContent = 'Grounding claim against Crossref / arXiv and running Multi-Source NLI...';
      try {
        const payload = { claim_text: claim, providers, limit: 4 };
        if (identifier) {
          if (identifier.includes('10.')) payload.dois = [identifier];
          else payload.arxiv_ids = [identifier];
        }
        const res = await fetch('/v1/verification/nli/ground', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) { out.textContent = 'Error: ' + (data.detail || 'Grounding failed'); return; }
        const mn = data.multi_nli;
        const refs = data.scholarly_references || [];
        let html = '';
        if (mn) {
          const badgeColor = mn.consensus_label === 'entailed' ? 'text-emerald-400' : (mn.consensus_label === 'contradicted' ? 'text-red-400' : 'text-[#C8A96B]');
          html += '<div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#252F3D]">' +
            '<span class="font-semibold ' + badgeColor + '">Grounded Consensus: ' + esc(mn.consensus_label.toUpperCase()) + ' (' + Math.round((mn.aggregate_confidence || 0) * 100) + '%) → ' + esc(mn.recommended_status) + '</span>' +
            '<span class="font-mono-tabular text-[#929CAB]">Avg CQ: ' + esc(mn.average_citation_quality) + ' · Sources: ' + (mn.source_verdicts || []).length + '</span>' +
          '</div>';
        } else {
          html += '<div class="text-[#C8A96B] pb-1">No reachable scholarly abstracts matched; check identifier or network access.</div>';
        }
        html += refs.map(renderScholarlyRefCard).join('');
        out.innerHTML = html;
      } catch (err) {
        out.textContent = 'Scholarly grounding failed: ' + err.message;
      }
    }

    async function refreshScholarlyCacheSummary() {
      const box = document.getElementById('scholarlyCacheSummary');
      if (!box) return;
      try {
        const [cacheRes, runsRes] = await Promise.all([
          fetch('/v1/verification/scholarly/cache'),
          fetch('/v1/verification/reverify/runs?limit=5')
        ]);
        const c = cacheRes.ok ? await cacheRes.json() : null;
        const r = runsRes.ok ? await runsRes.json() : null;
        const lastRun = r && Array.isArray(r.runs) && r.runs.length ? r.runs[0] : null;
        const cachePart = c
          ? ('Cache: ' + esc(c.cache?.active_entries ?? 0) + ' active (' + esc(c.stats?.cache_hits ?? 0) + ' hits, ' + esc(c.stats?.rate_limit_backoffs ?? 0) + ' backoffs)')
          : 'Cache: unavailable';
        const revPart = lastRun
          ? ('Last Re-Verify: checked=' + esc(lastRun.checked_count) + ', updated=' + esc(lastRun.updated_count) + ', contradicted=' + esc(lastRun.contradicted_count))
          : 'Re-Verify: no runs yet';
        box.textContent = cachePart + ' · ' + revPart;
      } catch (_) {}
    }

    async function clearScholarlyCacheUi() {
      const res = await fetch('/v1/verification/scholarly/cache', { method: 'DELETE' });
      const data = await res.json();
      const out = document.getElementById('reverifySweepOutput');
      if (out) {
        out.classList.remove('hidden');
        out.textContent = res.ok ? ('Cleared ' + (data.deleted ?? 0) + ' cached scholarly responses.') : ('Clear cache failed: ' + (data.detail || res.status));
      }
      refreshScholarlyCacheSummary();
    }

    async function runReverificationSweepUi(dryRun) {
      const out = document.getElementById('reverifySweepOutput');
      if (out) {
        out.classList.remove('hidden');
        out.textContent = (dryRun ? 'Previewing' : 'Running') + ' automated knowledge re-verification sweep...';
      }
      try {
        const res = await fetch('/v1/verification/reverify/sweep', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dry_run: Boolean(dryRun), stale_after_hours: 0 })
        });
        const d = await res.json();
        if (!res.ok) {
          if (out) out.textContent = 'Re-verification failed: ' + (d.detail || res.status);
          return;
        }
        if (out) {
          out.innerHTML =
            '<div class="flex flex-wrap justify-between gap-2 pb-1 border-b border-[#252F3D]">' +
              '<span class="text-emerald-400">' + (d.dry_run ? 'DRY-RUN' : 'EXECUTED') + ' · ' + esc(d.run_id) + '</span>' +
              '<span class="text-[#929CAB]">checked=' + esc(d.checked_count) + ' · updated=' + esc(d.updated_count) + ' · contradicted=' + esc(d.contradicted_count) + ' · edges=' + esc(d.edges_created) + '</span>' +
            '</div>' +
            '<div class="pt-1 space-y-1">' +
              (d.details || []).slice(0, 6).map(item =>
                '<div class="text-[11px] text-[#D9E0E8]">' + esc(item.record_id) + ' [' + esc(item.outcome) + ']: ' + esc(item.previous_status) + ' -> ' + esc(item.new_status) + ' · ' + esc(item.reason) + '</div>'
              ).join('') +
            '</div>';
        }
        refreshVerification();
      } catch (err) {
        if (out) out.textContent = 'Re-verification error: ' + err.message;
      }
    }

    async function refreshVerification() {
      try {
        refreshScholarlyCacheSummary();
        const res = await fetch('/v1/knowledge');
        const items = await res.json();
        renderKnowledgeList(items);
        if (selectedKnowledgeId) loadKnowledgeDetail(selectedKnowledgeId);
        else if (items.length > 0) loadKnowledgeDetail(items[0].record_id);
      } catch (err) { console.error(err); }
    }

    async function searchKnowledge() {
      const q = document.getElementById('knowledgeSearchInput').value.trim();
      const res = await fetch(q ? '/v1/knowledge?q=' + encodeURIComponent(q) : '/v1/knowledge');
      renderKnowledgeList(await res.json());
    }

    function renderKnowledgeList(items) {
      document.getElementById('knowledgeCountLabel').textContent = items.length + ' records';
      const container = document.getElementById('knowledgeListContainer');
      if (!items.length) {
        container.innerHTML = '<div class="p-6 text-xs text-[#929CAB]">No knowledge records indexed yet.</div>';
        return;
      }
      container.innerHTML = items.map(k => {
        const active = k.record_id === selectedKnowledgeId;
        const ver = k.metadata && k.metadata.version ? ('v' + k.metadata.version) : 'v1';
        const supTag = k.metadata && k.metadata.superseded_by ? ' · superseded' : '';
        return '<button onclick="loadKnowledgeDetail(\\'' + esc(k.record_id) + '\\')" class="w-full text-left p-4 hover:bg-[#101827]/70 transition-colors ' + (active ? 'bg-[#101827]' : '') + '">' +
          '<div class="font-medium text-sm text-[#F4F3EF]">' + esc(k.title) + '</div>' +
          '<div class="text-xs text-[#929CAB] font-mono-tabular mt-1">' + esc(k.record_id) + ' · ' + esc(ver) + esc(supTag) + ' · ' + esc(k.verification_status) + ' · ' + (k.claims ? k.claims.length : 0) + ' claims</div></button>';
      }).join('');
    }

    async function loadKnowledgeDetail(recordId) {
      selectedKnowledgeId = recordId;
      const [res, linRes] = await Promise.all([
        fetch('/v1/knowledge/' + encodeURIComponent(recordId)),
        fetch('/v1/knowledge/' + encodeURIComponent(recordId) + '/lineage')
      ]);
      if (!res.ok) return;
      const rec = await res.json();
      const lin = linRes.ok ? await linRes.json() : null;
      const panel = document.getElementById('verificationDetailPanel');
      const verLabel = 'v' + ((rec.metadata && rec.metadata.version) || (lin && lin.version) || 1);
      const latestTag = (lin && lin.superseded_by) ? ('Superseded by ' + lin.superseded_by) : 'Latest Version';
      let html = '<div class="space-y-6"><div class="pb-4 border-b border-[#252F3D]/80 flex flex-col sm:flex-row sm:items-start justify-between gap-4">';
      html += '<div><h2 class="text-base font-semibold text-[#F4F3EF]">' + esc(rec.title) + ' <span class="text-xs font-mono-tabular text-[#C8A96B]">(' + esc(verLabel) + ')</span></h2>';
      html += '<div class="text-xs text-[#929CAB] font-mono-tabular mt-1">' + esc(rec.record_id) + ' · Status: ' + esc(rec.verification_status) + ' · ' + esc(latestTag) + '</div></div>';
      html += '<button onclick="approveFullRecord(\\'' + esc(rec.record_id) + '\\')" class="px-3.5 py-2 rounded-[10px] bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap shrink-0">Sign Off Record</button></div>';
      html += '<p class="text-xs text-[#D9E0E8] leading-relaxed">' + esc(rec.content) + '</p>';
      if (lin && Array.isArray(lin.edges) && lin.edges.length > 0) {
        html += '<div class="p-3 rounded-[10px] bg-[#030509] border border-[#252F3D] space-y-2"><div class="text-xs font-semibold text-[#D9E0E8]">Versioned Claim Lineage (' + lin.edges.length + ' edges · supports=' + esc(lin.summary?.supports ?? 0) + ', contradicts=' + esc(lin.summary?.contradicts ?? 0) + ', supersedes=' + esc(lin.summary?.supersedes ?? 0) + ')</div>';
        html += '<div class="space-y-1">' + lin.edges.slice(0, 6).map(e => {
          const relCol = e.relation_type === 'SUPPORTS' ? 'text-emerald-400' : (e.relation_type === 'CONTRADICTS' ? 'text-rose-400' : 'text-[#C8A96B]');
          return '<div class="text-[11px] font-mono-tabular text-[#D9E0E8]"><span class="' + relCol + '">' + esc(e.relation_type) + '</span> (' + Math.round((e.confidence || 0) * 100) + '%) → ' + esc(e.target_record_id || e.target_uri || 'inline') + ' · ' + esc(e.rationale || e.target_claim_text || '') + '</div>';
        }).join('') + '</div></div>';
      }
      html += '<div class="space-y-3"><h3 class="text-xs font-semibold text-[#D9E0E8]">Extracted Claims & Evidence (' + (rec.evidence || []).length + ')</h3>';
      (rec.evidence || []).forEach(ev => {
        const claimText = ev.data && ev.data.claim_text ? ev.data.claim_text : ev.claim_id;
        html += '<div class="p-4 rounded-[10px] bg-[#030509] border border-[#252F3D] space-y-3">';
        html += '<div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2"><p class="text-xs font-medium text-[#F4F3EF]">' + esc(claimText) + '</p>';
        html += '<span class="text-xs font-mono-tabular shrink-0 text-[#C8A96B]">' + esc(ev.verification_status) + '</span></div>';
        html += '<div class="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2 border-t border-[#252F3D]/60">';
        html += '<input id="uri-' + esc(ev.evidence_id) + '" type="text" placeholder="Citation URI" value="' + esc(ev.source_uri || '') + '" class="sm:col-span-4 bg-[#101827] border border-[#252F3D] rounded px-2.5 py-1.5 text-xs text-[#D9E0E8]" />';
        html += '<input id="note-' + esc(ev.evidence_id) + '" type="text" placeholder="Expert review note" class="sm:col-span-4 bg-[#101827] border border-[#252F3D] rounded px-2.5 py-1.5 text-xs text-[#D9E0E8]" />';
        html += '<div class="sm:col-span-4 flex gap-1.5">';
        html += '<button onclick="runClaimNliCheck(\\'' + esc(rec.record_id) + '\\', \\'' + esc(ev.evidence_id) + '\\')" class="py-1.5 px-2.5 rounded border border-[#C8A96B]/45 text-[#C8A96B] text-xs font-medium">NLI</button>';
        html += '<button onclick="reviewEvidenceItem(\\'' + esc(ev.evidence_id) + '\\', \\'SUPPORTED\\')" class="flex-1 py-1.5 px-2 rounded bg-emerald-600/90 text-white text-xs font-medium">Approve</button>';
        html += '<button onclick="reviewEvidenceItem(\\'' + esc(ev.evidence_id) + '\\', \\'CONTRADICTED\\')" class="flex-1 py-1.5 px-2 rounded border border-red-800 text-red-300 text-xs font-medium">Reject</button>';
        html += '</div></div><div id="nli-res-' + esc(ev.evidence_id) + '" class="hidden text-[11px] font-mono-tabular p-2 rounded bg-[#101827] border border-[#252F3D] text-[#D9E0E8]"></div></div>';
      });
      html += '</div></div>';
      panel.innerHTML = html;
      panel.dataset.recordContent = rec.content || '';
      panel.dataset.claimsJson = JSON.stringify((rec.evidence || []).map(e => ({ evidence_id: e.evidence_id, claim_id: e.claim_id, claim_text: (e.data && e.data.claim_text) ? e.data.claim_text : e.claim_id })));
    }

    async function runClaimNliCheck(recordId, evidenceId) {
      const panel = document.getElementById('verificationDetailPanel');
      const out = document.getElementById('nli-res-' + evidenceId);
      if (!panel || !out) return;
      let claimText = '', claimId = '';
      try {
        const claims = JSON.parse(panel.dataset.claimsJson || '[]');
        const found = claims.find(c => c.evidence_id === evidenceId);
        if (found) { claimText = found.claim_text; claimId = found.claim_id; }
      } catch (_) {}
      const sourceUri = (document.getElementById('uri-' + evidenceId)?.value || '').trim();
      out.classList.remove('hidden');
      out.textContent = 'Running NLI check...';
      const body = { record_id: recordId, claim_id: claimId || evidenceId, claim_text: claimText || 'Verify claim', evidence_text: panel.dataset.recordContent || claimText, verify_citation: Boolean(sourceUri) };
      if (sourceUri) body.source_uri = sourceUri;
      const res = await fetch('/v1/verification/nli', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      out.textContent = res.ok ? ('NLI: ' + data.label + ' (' + Math.round((data.confidence || 0) * 100) + '%) · CQ=' + (data.citation_quality?.overall_score ?? '-') + ' · ' + data.rationale) : ('Error: ' + data.detail);
    }

    async function syncKnowledgeToNeo4j() {
      const res = await fetch('/v1/knowledge/neo4j/sync', { method: 'POST' });
      const data = await res.json();
      const banner = document.getElementById('neo4jSyncBanner');
      if (banner) { banner.classList.remove('hidden'); banner.textContent = 'Graph Sync (' + (data.mode || 'local_fallback') + '): ' + (data.nodes_synced || 0) + ' nodes'; }
    }

    async function approveFullRecord(recordId) {
      await fetch('/v1/knowledge/' + encodeURIComponent(recordId) + '/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'HUMAN_REVIEWED', reviewer_node_id: 'human-expert-001', review_notes: 'Signed off' })
      });
      refreshVerification();
    }

    async function reviewEvidenceItem(evidenceId, status) {
      const sourceUri = document.getElementById('uri-' + evidenceId)?.value || '';
      const note = document.getElementById('note-' + evidenceId)?.value || ('Marked ' + status);
      await fetch('/v1/evidence/' + encodeURIComponent(evidenceId) + '/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reviewer_node_id: 'human-expert-001', note, source_uri: sourceUri || null })
      });
      refreshVerification();
    }

    // ---------- VIEW 5: DEPARTMENTS & DOMAINS ----------
    async function refreshDomainsView() {
      const [bpRes, domRes] = await Promise.all([fetch('/v1/blueprint'), fetch('/v1/domains')]);
      const bp = await bpRes.json();
      const domains = await domRes.json();

      document.getElementById('departmentsGrid').innerHTML = (bp.departments || []).map((d, idx) =>
        '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-4 space-y-2"><div class="text-xs font-mono-tabular text-[#C8A96B]">0' + (idx + 1) + '</div><div class="text-sm font-semibold text-[#F4F3EF]">' + esc(d.name) + '</div><p class="text-xs text-[#929CAB]">' + esc(d.focus) + '</p></div>'
      ).join('');
      document.getElementById('governanceOfficesList').innerHTML = (bp.governance_offices || []).map(g => '<li>' + esc(g) + '</li>').join('');
      document.getElementById('technicalLayersGrid').innerHTML = (bp.technical_layers || []).map(l =>
        '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D]/80"><div class="font-mono-tabular text-[#C8A96B]">L' + String(l.layer).padStart(2, '0') + ' · ' + esc(l.name) + '</div><div class="text-[#929CAB] mt-0.5">' + esc(l.role) + '</div></div>'
      ).join('');
      document.getElementById('roadmapPhasesGrid').innerHTML = (bp.engineering_roadmap || bp.roadmap_phases || []).map(p =>
        '<div class="p-3 rounded bg-[#030509] border border-[#252F3D]/80 space-y-1"><div class="flex justify-between font-mono-tabular"><span class="text-[#C8A96B]">Phase ' + esc(p.phase) + '</span><span class="text-emerald-400">' + esc(p.status) + '</span></div><div class="font-medium text-[#F4F3EF]">' + esc(p.title) + '</div></div>'
      ).join('');
      document.getElementById('proposedStackList').innerHTML = (bp.proposed_stack || []).map(s =>
        '<div class="p-3 rounded bg-[#030509] border border-[#252F3D]/80"><div class="font-medium text-[#C8A96B]">' + esc(s.layer) + '</div><div class="text-[#D9E0E8]">' + esc((s.stack || []).join(' · ')) + '</div></div>'
      ).join('');
      document.getElementById('domainTemplateList').innerHTML = (bp.domain_node_template || []).map((mod, i) =>
        '<div class="p-2 rounded bg-[#030509] border border-[#252F3D]/80 text-[#D9E0E8]"><span class="font-mono-tabular text-[#C8A96B]">' + String(i + 1).padStart(2, '0') + '.</span> ' + esc(mod) + '</div>'
      ).join('');
      document.getElementById('completionMatrixGrid').innerHTML = (bp.completion_matrix || []).map(item =>
        '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D]/80 flex items-center justify-between gap-2"><div class="min-w-0"><div class="font-medium text-[#D9E0E8] truncate">' + esc(item.area) + '</div></div><span class="font-mono-tabular text-[11px] text-emerald-400">' + esc(item.runtime_status) + '</span></div>'
      ).join('');
      document.getElementById('domainSelect').innerHTML = domains.map(dom => '<option value="' + esc(dom.key) + '">' + esc(dom.name) + '</option>').join('');
      document.getElementById('domainsGrid').innerHTML = domains.map(dom =>
        '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-5 flex flex-col justify-between space-y-3"><div><div class="text-sm font-semibold text-[#F4F3EF]">' + esc(dom.name) + '</div><div class="text-xs text-[#929CAB] mt-1">' + esc(dom.department) + '</div><div class="text-xs text-[#929CAB] mt-2">' + esc((dom.specializations || []).join(' · ')) + '</div></div><div class="pt-3 border-t border-[#252F3D]/80 flex justify-between text-xs"><span class="font-mono-tabular text-[#929CAB]">' + esc(dom.domain_id) + '</span><button onclick="quickRunDomain(\\'' + esc(dom.key) + '\\')" class="text-[#C8A96B] hover:underline">Run Node</button></div></div>'
      ).join('');
    }

    async function runSelectedDomain() { await executeDomainAndShow(document.getElementById('domainSelect').value, document.getElementById('domainRunQuestion').value); }
    async function quickRunDomain(key) { document.getElementById('domainSelect').value = key; await executeDomainAndShow(key, document.getElementById('domainRunQuestion').value); }
    async function executeDomainAndShow(key, question) {
      const out = document.getElementById('domainRunOutput');
      out.classList.remove('hidden'); out.textContent = 'Running domain node...';
      const res = await fetch('/v1/domains/' + encodeURIComponent(key) + '/run?title=Domain+Analysis&question=' + encodeURIComponent(question), { method: 'POST' });
      out.textContent = JSON.stringify(await res.json(), null, 2);
    }

    // ---------- VIEW 6: UICP 0.2 & ED25519 KEYS ----------
    async function refreshUicpKeys() {
      const res = await fetch('/v1/uicp/keys');
      const keys = res.ok ? await res.json() : [];
      const box = document.getElementById('uicpKeysList');
      if (!box) return;
      box.innerHTML = keys.length ? keys.map(k => {
        const badge = k.status === 'active' ? 'text-emerald-400' : (k.status === 'grace' ? 'text-[#C8A96B]' : 'text-rose-400');
        return '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D] flex flex-wrap items-center justify-between gap-2">' +
          '<div class="min-w-0"><span class="font-semibold text-[#F4F3EF]">' + esc(k.node_id) + '</span> · <span class="font-mono-tabular text-[#929CAB]">' + esc(k.key_id) + ' (v' + esc(k.version) + ')</span>' +
          '<div class="font-mono-tabular text-[11px] text-[#929CAB] truncate">fp: ' + esc(k.fingerprint_sha256) + '</div></div>' +
          '<div class="flex items-center gap-3 shrink-0"><span class="font-mono-tabular ' + badge + '">' + esc(k.status) + '</span>' +
          (k.status !== 'revoked' ? '<button onclick="revokeEd25519Key(\\'' + esc(k.key_id) + '\\')" class="text-rose-400 hover:underline">Revoke</button>' : '') +
          '</div></div>';
      }).join('') : '<div class="text-[#929CAB]">No Ed25519 keys provisioned yet. Click Provision above to create a federated node keypair.</div>';
    }

    async function provisionEd25519Key() {
      const node_id = document.getElementById('edNodeIdInput').value.trim();
      if (!node_id) return;
      await fetch('/v1/uicp/keys/provision', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ node_id }) });
      refreshUicpKeys();
    }

    async function rotateEd25519Key() {
      const node_id = document.getElementById('edNodeIdInput').value.trim();
      const grace_period_seconds = Number(document.getElementById('edGraceSecInput').value || 3600);
      if (!node_id) return;
      await fetch('/v1/uicp/keys/' + encodeURIComponent(node_id) + '/rotate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grace_period_seconds }) });
      refreshUicpKeys();
    }

    async function revokeEd25519Key(keyId) {
      await fetch('/v1/uicp/keys/' + encodeURIComponent(keyId), { method: 'DELETE' });
      refreshUicpKeys();
    }

    async function signUicpEditorEd25519() {
      const resBox = document.getElementById('uicpValidationResult');
      resBox.classList.remove('hidden');
      try {
        const msg = JSON.parse(document.getElementById('uicpInput').value);
        const res = await fetch('/v1/uicp/sign', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: msg, algorithm: 'Ed25519' })
        });
        const data = await res.json();
        if (!res.ok) {
          resBox.className = 'p-3 rounded-[10px] text-xs font-mono-tabular bg-red-950/50 border border-red-800 text-red-300';
          resBox.textContent = data.detail || 'Ed25519 sign failed';
          return;
        }
        document.getElementById('uicpInput').value = JSON.stringify(data, null, 2);
        resBox.className = 'p-3 rounded-[10px] text-xs font-mono-tabular bg-emerald-950/50 border border-emerald-800 text-emerald-300';
        resBox.textContent = 'Signed UICP/0.2 envelope with Ed25519 key ' + (data.security_context?.key_id || '');
      } catch (err) {
        resBox.className = 'p-3 rounded-[10px] text-xs font-mono-tabular bg-red-950/50 border border-red-800 text-red-300';
        resBox.textContent = err.message;
      }
    }

    async function validateUicpMessage() {
      const resBox = document.getElementById('uicpValidationResult');
      resBox.classList.remove('hidden');
      try {
        const body = JSON.parse(document.getElementById('uicpInput').value);
        const checkReplay = document.getElementById('uicpCheckReplay')?.checked === true;
        const requireEd = document.getElementById('uicpRequireEd25519')?.checked === true;
        const res = await fetch('/v1/uicp/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: body, check_replay: checkReplay, verify_signature: Boolean(body.security_context?.signature || requireEd), require_ed25519: requireEd })
        });
        const data = await res.json();
        if (data.valid) {
          resBox.className = 'p-3 rounded-[10px] text-xs font-mono-tabular bg-emerald-950/50 border border-emerald-800 text-emerald-300';
          resBox.textContent = 'Valid UICP/' + (body.protocol_version || '0.1') + ' envelope' + (data.signature_alg ? ' [' + data.signature_alg + ' verified]' : '');
        } else {
          resBox.className = 'p-3 rounded-[10px] text-xs font-mono-tabular bg-red-950/50 border border-red-800 text-red-300 whitespace-pre-wrap';
          resBox.textContent = (data.error_code ? '[' + data.error_code + '] ' : '') + data.errors.join('\\n');
        }
      } catch (err) {
        resBox.className = 'p-3 rounded-[10px] text-xs font-mono-tabular bg-red-950/50 border border-red-800 text-red-300';
        resBox.textContent = 'JSON parse error: ' + err.message;
      }
    }

    async function verifyAuditChain() {
      const res = await fetch('/v1/audit/verify');
      const data = await res.json();
      const b = document.getElementById('auditVerifyBanner');
      if (b) {
        b.classList.remove('hidden');
        b.textContent = 'SHA-256 Audit Chain: valid=' + data.valid + ' · entries=' + data.total_events + (data.head_hash ? ' · head=' + data.head_hash : '');
      }
    }

    async function refreshReproducibility() {
      refreshUicpKeys();
      const [repRes, bpRes, audRes] = await Promise.all([fetch('/v1/reproducibility'), fetch('/v1/blueprint'), fetch('/v1/audit?limit=30')]);
      const items = await repRes.json();
      const bp = await bpRes.json();
      const audits = await audRes.json();

      document.getElementById('reproList').innerHTML = items.length ? items.slice().reverse().map(r =>
        '<div class="p-3.5 rounded-[10px] bg-[#030509] border border-[#252F3D] space-y-1.5"><div class="flex justify-between font-mono-tabular"><span class="text-[#F4F3EF]">' + esc(r.task_id) + '</span><span class="text-[#C8A96B]">' + esc(String(r.input_hash).slice(0, 16)) + '…</span></div><div class="text-[#929CAB]">Nodes: ' + esc(r.participating_nodes.join(', ')) + '</div></div>'
      ).join('') : '<div class="text-[#929CAB] py-8 text-center">No reproducibility records yet.</div>';

      document.getElementById('uicpModulesList').innerHTML = (bp.uicp_modules || []).map(m =>
        '<div class="flex items-center justify-between p-2 rounded bg-[#030509] border border-[#252F3D]/80"><span class="font-mono-tabular text-[#C8A96B]">' + esc(m.code) + '</span><span class="text-[#D9E0E8]">' + esc(m.name) + '</span></div>'
      ).join('');

      document.getElementById('auditLogList').innerHTML = audits.length ? audits.map(a =>
        '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D]/80 flex justify-between gap-2"><div><span class="font-mono-tabular text-emerald-400">' + esc(a.action) + '</span> · <span class="text-[#D9E0E8]">' + esc(a.detail) + '</span></div><span class="font-mono-tabular text-[#929CAB] shrink-0">' + esc(a.actor_node_id) + '</span></div>'
      ).join('') : '<div class="text-[#929CAB] py-4">No audit events recorded yet.</div>';
    }

    // ---------- VIEW 7: VISUAL DAG WORKFLOW BUILDER ----------
    let dagStepsState = [
      { step_id: 'step-plan', name: 'Decompose Scope', agent_id: 'agent-planning-001', depends_on: [], requires_approval: false },
      { step_id: 'step-research', name: 'Gather Multi-Source Evidence', agent_id: 'agent-research-001', depends_on: ['step-plan'], requires_approval: false },
      { step_id: 'step-human-gate', name: 'Expert Verification Gate', agent_id: 'agent-verification-001', depends_on: ['step-research'], requires_approval: true },
      { step_id: 'step-synth', name: 'Final Synthesis Deliverable', agent_id: 'agent-synthesis-001', depends_on: ['step-human-gate'], requires_approval: false }
    ];

    function resetDagTemplate() {
      dagStepsState = [
        { step_id: 'step-plan', name: 'Decompose Scope', agent_id: 'agent-planning-001', depends_on: [], requires_approval: false },
        { step_id: 'step-research', name: 'Gather Multi-Source Evidence', agent_id: 'agent-research-001', depends_on: ['step-plan'], requires_approval: false },
        { step_id: 'step-human-gate', name: 'Expert Verification Gate', agent_id: 'agent-verification-001', depends_on: ['step-research'], requires_approval: true },
        { step_id: 'step-synth', name: 'Final Synthesis Deliverable', agent_id: 'agent-synthesis-001', depends_on: ['step-human-gate'], requires_approval: false }
      ];
      renderVisualDag();
    }

    function addDagStepNode() {
      const name = document.getElementById('dagStepName').value.trim();
      const agent_id = document.getElementById('dagStepAgent').value;
      const requires_approval = document.getElementById('dagStepGate').checked;
      if (!name) return;
      const step_id = 'step-' + (dagStepsState.length + 1) + '-' + Date.now().toString(36).slice(-3);
      dagStepsState.push({ step_id, name, agent_id, depends_on: [], requires_approval });
      document.getElementById('dagStepName').value = '';
      renderVisualDag();
    }

    function addDagDependencyEdge() {
      const fromId = document.getElementById('dagEdgeFrom').value;
      const toId = document.getElementById('dagEdgeTo').value;
      if (!fromId || !toId || fromId === toId) return;
      const tgt = dagStepsState.find(s => s.step_id === toId);
      if (tgt && !tgt.depends_on.includes(fromId)) {
        tgt.depends_on.push(fromId);
      }
      renderVisualDag();
    }

    function removeDagStep(stepId) {
      dagStepsState = dagStepsState.filter(s => s.step_id !== stepId);
      dagStepsState.forEach(s => { s.depends_on = s.depends_on.filter(d => d !== stepId); });
      renderVisualDag();
    }

    function computeDagWaves(steps) {
      const depth = {};
      steps.forEach(s => { depth[s.step_id] = 0; });
      for (let pass = 0; pass < steps.length; pass++) {
        steps.forEach(s => {
          s.depends_on.forEach(dep => {
            if (depth[dep] !== undefined) {
              depth[s.step_id] = Math.max(depth[s.step_id], depth[dep] + 1);
            }
          });
        });
      }
      return depth;
    }

    function renderVisualDag() {
      const svgBox = document.getElementById('dagSvgContainer');
      const listBox = document.getElementById('dagStepsList');
      const fromSel = document.getElementById('dagEdgeFrom');
      const toSel = document.getElementById('dagEdgeTo');
      const waveLabel = document.getElementById('dagWaveSummary');
      if (!svgBox || !listBox) return;

      const depths = computeDagWaves(dagStepsState);
      const waves = {};
      dagStepsState.forEach(s => {
        const w = depths[s.step_id] || 0;
        waves[w] = waves[w] || [];
        waves[w].push(s);
      });
      const maxWave = Math.max(0, ...Object.keys(waves).map(Number));
      if (waveLabel) waveLabel.textContent = dagStepsState.length + ' steps · ' + (maxWave + 1) + ' topological wave(s)';

      const optHtml = dagStepsState.map(s => '<option value="' + esc(s.step_id) + '">' + esc(s.name + ' (' + s.step_id + ')') + '</option>').join('');
      if (fromSel) fromSel.innerHTML = optHtml;
      if (toSel) { toSel.innerHTML = optHtml; if (dagStepsState.length > 1) toSel.selectedIndex = dagStepsState.length - 1; }

      listBox.innerHTML = dagStepsState.map(s =>
        '<div class="p-2 rounded bg-[#030509] border border-[#252F3D] flex items-center justify-between gap-2">' +
          '<div class="min-w-0"><div class="font-medium text-[#D9E0E8] truncate">' + esc(s.name) + (s.requires_approval ? ' <span class="text-[#C8A96B]">[GATE]</span>' : '') + '</div>' +
          '<div class="font-mono-tabular text-[11px] text-[#929CAB] truncate">' + esc(s.agent_id) + ' · deps: ' + esc(s.depends_on.join(', ') || 'root') + '</div></div>' +
          '<button onclick="removeDagStep(\\'' + esc(s.step_id) + '\\')" class="text-[#929CAB] hover:text-red-400 shrink-0">Remove</button>' +
        '</div>'
      ).join('');

      const width = Math.max(640, (maxWave + 1) * 190 + 60);
      const height = 270;
      const pos = {};
      Object.keys(waves).forEach(wk => {
        const wIdx = Number(wk);
        const col = waves[wk];
        const x = 100 + wIdx * 185;
        col.forEach((s, rowIdx) => {
          const y = ((rowIdx + 1) * height) / (col.length + 1);
          pos[s.step_id] = { x, y, step: s };
        });
      });

      let svg = '<svg viewBox="0 0 ' + width + ' ' + height + '" class="w-full h-auto min-w-[540px]">';
      dagStepsState.forEach(s => {
        const p2 = pos[s.step_id];
        s.depends_on.forEach(dep => {
          const p1 = pos[dep];
          if (p1 && p2) {
            svg += '<line x1="' + (p1.x + 68) + '" y1="' + p1.y + '" x2="' + (p2.x - 68) + '" y2="' + p2.y + '" stroke="#C8A96B" stroke-width="1.6" stroke-opacity="0.72" />';
          }
        });
      });
      dagStepsState.forEach(s => {
        const p = pos[s.step_id];
        const stroke = s.requires_approval ? '#C8A96B' : '#315D91';
        svg += '<g><rect x="' + (p.x - 68) + '" y="' + (p.y - 24) + '" width="136" height="48" rx="10" fill="#101827" stroke="' + stroke + '" stroke-width="1.5" />';
        svg += '<text x="' + p.x + '" y="' + (p.y - 3) + '" text-anchor="middle" fill="#F4F3EF" font-size="10" font-weight="600">' + esc(s.name.slice(0, 19)) + '</text>';
        svg += '<text x="' + p.x + '" y="' + (p.y + 12) + '" text-anchor="middle" fill="#929CAB" font-size="8" font-family="IBM Plex Mono, monospace">' + esc(s.agent_id.replace('agent-', '').replace('-001', '')) + (s.requires_approval ? ' · GATE' : '') + '</text></g>';
      });
      svg += '</svg>';
      svgBox.innerHTML = svg;
    }

    async function launchVisualDagWorkflow() {
      const title = document.getElementById('wfTitle').value.trim() || 'Visual DAG Run';
      const objective = document.getElementById('wfObjective').value.trim() || 'Visual DAG Execution';
      await fetch('/v1/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, objective, auto_run: true, custom_steps: dagStepsState })
      });
      refreshWorkflowsAndTools();
    }

    async function refreshWorkflowsAndTools() {
      const res = await fetch('/v1/workflows');
      const items = await res.json();
      document.getElementById('workflowsList').innerHTML = items.length ? items.map(wf => {
        const awaiting = (wf.steps || []).find(s => s.status === 'awaiting_approval');
        return '<div class="p-4 rounded bg-[#030509] border border-[#252F3D] space-y-2"><div class="flex justify-between gap-2"><span class="font-semibold text-[#F4F3EF]">' + esc(wf.title) + '</span><span class="font-mono-tabular text-[#C8A96B]">' + esc(wf.status) + '</span></div><div class="text-[#929CAB] font-mono-tabular">' + esc((wf.steps || []).map(s => s.step_id + ':' + s.status).join(' → ')) + '</div>' + (awaiting ? '<button onclick="approveWorkflowGate(\\'' + esc(wf.workflow_id) + '\\', \\'' + esc(awaiting.step_id) + '\\')" class="px-3 py-1.5 rounded cd-btn-gold text-[#030509] font-semibold">Approve Human Gate (' + esc(awaiting.step_id) + ')</button>' : '') + '</div>';
      }).join('') : '<div class="text-[#929CAB]">No workflows launched yet.</div>';
    }

    async function approveWorkflowGate(wfId, stepId) {
      await fetch('/v1/workflows/' + encodeURIComponent(wfId) + '/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step_id: stepId }) });
      refreshWorkflowsAndTools();
    }

    // ---------- VIEW 8: SANDBOXED TOOLS & WASM ----------
    async function refreshToolsAndSandbox() {
      const [tRes, exRes, stRes] = await Promise.all([
        fetch('/v1/tools'),
        fetch('/v1/sandbox/executions'),
        fetch('/v1/sandbox/runner/status')
      ]);
      const tools = await tRes.json();
      const execs = exRes.ok ? await exRes.json() : [];
      const runnerSt = stRes.ok ? await stRes.json() : null;
      const statusEl = document.getElementById('sandboxSidecarStatus');
      if (statusEl && runnerSt) {
        statusEl.textContent = runnerSt.configured
          ? ('Sidecar: ' + (runnerSt.circuit_state || 'closed') + ' · fallback=' + Boolean(runnerSt.fallback_on_open))
          : 'Sandbox: local worker_threads + vm';
      }
      document.getElementById('registeredToolsList').innerHTML = tools.map(t =>
        '<div class="p-2 rounded bg-[#030509] border border-[#252F3D] flex justify-between"><span class="font-mono-tabular text-[#C8A96B]">' + esc(t.tool_id) + '</span><span class="text-[#929CAB] truncate ml-2">' + esc(t.description) + '</span></div>'
      ).join('');
      document.getElementById('sandboxExecutionsList').innerHTML = execs.length ? execs.slice(0, 8).map(e =>
        '<div class="p-2 rounded bg-[#030509] border border-[#252F3D] flex justify-between font-mono-tabular"><span>' + esc(e.listing_id || e.plugin_id) + ' (' + esc(e.sandbox_mode || e.engine) + ')</span><span class="text-emerald-400">' + esc(e.status) + '</span></div>'
      ).join('') : '<div class="text-[#929CAB]">No sandbox executions logged yet.</div>';
    }

    async function runSelectedTool() {
      const toolId = document.getElementById('toolSelect').value;
      const box = document.getElementById('toolOutputBox');
      try {
        const body = JSON.parse(document.getElementById('toolPayloadInput').value);
        const res = await fetch('/v1/tools/' + encodeURIComponent(toolId) + '/execute', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        box.textContent = JSON.stringify(await res.json(), null, 2);
      } catch (err) { box.textContent = err.message; }
    }

    async function validateSandboxCode() {
      const code = document.getElementById('pluginCodeInput').value;
      const res = await fetch('/v1/sandbox/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      document.getElementById('sandboxOutputBox').textContent = JSON.stringify(await res.json(), null, 2);
    }

    async function executeIsolatedJsSample() {
      const code = document.getElementById('pluginCodeInput').value;
      const res = await fetch('/v1/sandbox/js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, input: { a: 19, b: 23 } })
      });
      document.getElementById('sandboxOutputBox').textContent = JSON.stringify(await res.json(), null, 2);
      refreshToolsAndSandbox();
    }

    async function runSampleWasm() {
      // Valid minimal WASM adding two i32 params: (export "add")
      const wasm_base64 = 'AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=';
      const res = await fetch('/v1/sandbox/wasm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wasm_base64, export_fn: 'add', args: [19, 23] })
      });
      document.getElementById('sandboxOutputBox').textContent = JSON.stringify(await res.json(), null, 2);
      refreshToolsAndSandbox();
    }

    // ---------- VIEW 9: MODEL HUB & TELEMETRY ----------
    async function refreshModelsAndAgents() {
      const [mRes, tRes] = await Promise.all([fetch('/v1/models'), fetch('/v1/models/telemetry')]);
      const models = await mRes.json();
      const tel = tRes.ok ? await tRes.json() : { summary: {}, entries: [] };
      const sum = tel.summary || {};

      document.getElementById('modelTelemetrySummaryGrid').innerHTML =
        '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-4"><div class="text-xs text-[#929CAB]">Total Model Calls</div><div class="text-2xl font-bold font-mono-tabular text-[#F4F3EF] mt-1">' + esc(sum.total_calls ?? 0) + '</div></div>' +
        '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-4"><div class="text-xs text-[#929CAB]">Total Tokens</div><div class="text-2xl font-bold font-mono-tabular text-[#F4F3EF] mt-1">' + esc(sum.total_tokens ?? 0) + '</div></div>' +
        '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-4"><div class="text-xs text-[#929CAB]">Estimated Spend (USD)</div><div class="text-2xl font-bold font-mono-tabular text-[#C8A96B] mt-1">$' + esc(Number(sum.total_cost_usd || 0).toFixed(4)) + '</div></div>' +
        '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-4"><div class="text-xs text-[#929CAB]">Avg Latency</div><div class="text-2xl font-bold font-mono-tabular text-emerald-400 mt-1">' + esc(Math.round(sum.avg_latency_ms || 0)) + ' ms</div></div>';

      document.getElementById('modelHubList').innerHTML = models.map(m =>
        '<div class="p-4 rounded bg-[#030509] border border-[#252F3D] space-y-2"><div class="flex justify-between"><span class="font-semibold text-[#F4F3EF]">' + esc(m.display_name) + '</span><span class="font-mono-tabular text-[#C8A96B]">' + esc(m.health_status) + '</span></div><div class="text-[#929CAB] font-mono-tabular">' + esc(m.provider) + ' · ' + esc(m.model_name) + ' · ' + esc(m.avg_latency_ms) + 'ms</div><button onclick="benchmarkHubModel(\\'' + esc(m.model_id) + '\\')" class="px-2.5 py-1 rounded border border-[#252F3D] hover:bg-[#101827] text-[#D9E0E8]">Probe Health</button></div>'
      ).join('');

      document.getElementById('modelTelemetryFeed').innerHTML = (tel.entries || []).slice(0, 12).map(e =>
        '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D] flex justify-between font-mono-tabular"><span class="text-[#D9E0E8]">' + esc(e.model_id) + ' · ' + esc(e.model_name) + '</span><span class="text-[#929CAB]">' + esc(e.total_tokens) + ' tok · ' + esc(e.latency_ms) + 'ms · $' + esc(Number(e.estimated_cost_usd || 0).toFixed(5)) + '</span></div>'
      ).join('') || '<div class="text-[#929CAB]">No model call telemetry recorded yet.</div>';
    }

    async function benchmarkHubModel(id) { await fetch('/v1/models/' + encodeURIComponent(id) + '/benchmark', { method: 'POST' }); refreshModelsAndAgents(); }

    async function testModelSelectStrategy() {
      const strategy = document.getElementById('modelStrategySelect').value;
      const res = await fetch('/v1/models/select', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ strategy, count: 3 }) });
      const data = await res.json();
      const el = document.getElementById('modelSelectResult');
      const modelsList = Array.isArray(data.models) ? data.models : (Array.isArray(data.selected_models) ? data.selected_models : (Array.isArray(data) ? data : []));
      el.classList.remove('hidden');
      el.textContent = 'Selected (' + strategy + '): ' + modelsList.map(m => m.model_id || m.display_name).join(', ');
    }

    // ---------- VIEW 10: MULTI-AGENT ECOSYSTEM ----------
    let cachedAgentsList = [];
    async function refreshAgentsView() {
      const [res, critRes] = await Promise.all([fetch('/v1/agents'), fetch('/v1/agents/critique')]);
      const agents = await res.json();
      const critiques = critRes.ok ? await critRes.json() : [];
      cachedAgentsList = Array.isArray(agents) ? agents : [];
      const sel = document.getElementById('agentExecSelect');
      if (sel) {
        const prev = sel.value;
        sel.innerHTML = cachedAgentsList.map(a => '<option value="' + esc(a.agent_id) + '">' + esc(a.name) + ' (' + esc(a.agent_id) + ')</option>').join('');
        if (prev) sel.value = prev;
      }
      document.getElementById('agentEcosystemList').innerHTML = cachedAgentsList.map(a =>
        '<div class="p-4 rounded bg-[#030509] border border-[#252F3D] space-y-1.5"><div class="font-semibold text-[#F4F3EF]">' + esc(a.name) + '</div><div class="text-[#929CAB]">' + esc(a.role) + '</div><div class="text-[#929CAB] font-mono-tabular">Tools: ' + esc((a.allowed_tools || []).join(', ') || 'none') + ' · Runs: ' + esc(a.runs_completed) + '</div></div>'
      ).join('');
      const critBox = document.getElementById('critiqueSessionsList');
      if (critBox) {
        critBox.innerHTML = Array.isArray(critiques) && critiques.length ? critiques.slice(0, 8).map(c => {
          const lastRound = Array.isArray(c.rounds) && c.rounds.length ? c.rounds[c.rounds.length - 1] : null;
          const criticLine = lastRound && Array.isArray(lastRound.critiques)
            ? lastRound.critiques.map(cr => esc(cr.role.split(' ')[0]) + ':' + esc(cr.score)).join(' · ')
            : '';
          const statusColor = c.status === 'converged' || c.status === 'approved'
            ? 'text-emerald-400'
            : (c.status === 'rejected' ? 'text-rose-400' : 'text-[#C8A96B]');
          return '<div class="p-3 rounded bg-[#030509] border border-[#252F3D] space-y-1.5">' +
            '<div class="flex flex-wrap items-center justify-between gap-2">' +
              '<span class="font-semibold text-[#F4F3EF]">' + esc(c.title) + '</span>' +
              '<span class="font-mono-tabular ' + statusColor + '">' + esc(c.status) + ' · score=' + esc(c.final_consensus_score) + ' · rounds=' + esc((c.rounds || []).length) + '</span>' +
            '</div>' +
            '<div class="text-[#929CAB] truncate">' + esc(c.final_proposal || c.question) + '</div>' +
            (criticLine ? '<div class="text-[11px] font-mono-tabular text-[#929CAB]">' + criticLine + '</div>' : '') +
            (c.status === 'awaiting_human_gate' ? '<div class="flex items-center gap-2 pt-1"><button onclick="approveCritiqueGate(\\'' + esc(c.session_id) + '\\', true)" class="px-2.5 py-1 rounded cd-btn-gold text-[#030509] font-semibold whitespace-nowrap shrink-0">Approve Gate</button><button onclick="approveCritiqueGate(\\'' + esc(c.session_id) + '\\', false)" class="px-2.5 py-1 rounded border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 font-medium whitespace-nowrap shrink-0">Reject Gate</button></div>' : '') +
          '</div>';
        }).join('') : '<div class="text-[#929CAB]">No cross-critique sessions run yet.</div>';
      }
    }

    async function startCritiqueSession() {
      const title = (document.getElementById('critiqueTitleInput')?.value || '').trim() || 'Cross-Critique Session';
      const question = (document.getElementById('critiqueQuestionInput')?.value || '').trim();
      const execution_mode = document.getElementById('critiqueModeSelect')?.value || 'mock';
      const banner = document.getElementById('critiqueStatusBanner');
      const btn = document.getElementById('btnStartCritique');
      if (!question) {
        if (banner) { banner.classList.remove('hidden'); banner.textContent = 'Enter a question or proposal to start cross-critique.'; }
        return;
      }
      if (btn) { btn.disabled = true; btn.textContent = 'Running Critics...'; }
      if (banner) { banner.classList.remove('hidden'); banner.textContent = 'Running Proposer -> Security, NLI & Adversarial Skeptic Critics -> Refiner...'; }
      try {
        const res = await fetch('/v1/agents/critique', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, question, execution_mode })
        });
        const data = await res.json();
        if (!res.ok) {
          if (banner) banner.textContent = 'Error: ' + (data.detail || 'Cross-critique failed');
          return;
        }
        if (banner) banner.textContent = 'Session ' + data.session_id + ' · ' + data.status + ' · consensus=' + data.final_consensus_score + ' (' + (data.rounds || []).length + ' round/s)';
        await refreshAgentsView();
      } catch (err) {
        if (banner) banner.textContent = 'Request failed: ' + err.message;
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Start Cross-Critique'; }
      }
    }

    async function approveCritiqueGate(sessionId, approved) {
      const isApproved = approved !== false;
      await fetch('/v1/agents/critique/' + encodeURIComponent(sessionId) + '/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved: isApproved, notes: isApproved ? 'Approved via Control Center' : 'Rejected via Control Center' })
      });
      refreshAgentsView();
    }

    async function runSelectedAgentWithTools() {
      const id = document.getElementById('agentExecSelect').value;
      const prompt = document.getElementById('agentExecPrompt').value;
      const out = document.getElementById('agentExecOutput');
      out.classList.remove('hidden');
      const agent = cachedAgentsList.find(a => a.agent_id === id);
      const allowed = agent && Array.isArray(agent.allowed_tools) ? agent.allowed_tools : [];
      const tool_calls = [];
      if (allowed.includes('calculator_eval')) {
        tool_calls.push({ tool_id: 'calculator_eval', input: { expression: '21 * 2' } });
      } else if (allowed.includes('knowledge_rag_search')) {
        tool_calls.push({ tool_id: 'knowledge_rag_search', input: { query: prompt || 'telemetry', top_k: 3 } });
      } else if (allowed.includes('code_analyzer')) {
        tool_calls.push({ tool_id: 'code_analyzer', input: { code: 'function ok() { return 1; }' } });
      } else if (allowed.includes('json_transform')) {
        tool_calls.push({ tool_id: 'json_transform', input: { data: { prompt }, pick: ['prompt'] } });
      }
      const res = await fetch('/v1/agents/' + encodeURIComponent(id) + '/execute-with-tools', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: { question: prompt }, tool_calls })
      });
      out.textContent = JSON.stringify(await res.json(), null, 2);
      refreshAgentsView();
    }

    // ---------- VIEW 11: COMPUTE, DLQ & MARKETPLACE 2.0 ----------
    async function refreshMarketplaceAndWorkers() {
      const [sumRes, wRes, mRes, dlqRes] = await Promise.all([
        fetch('/v1/workers/summary'), fetch('/v1/workers'), fetch('/v1/marketplace'), fetch('/v1/workers/dlq')
      ]);
      const s = await sumRes.json();
      document.getElementById('wsTotal').textContent = s.total_workers;
      document.getElementById('wsIdle').textContent = s.idle;
      document.getElementById('wsGpu').textContent = s.gpu_workers;
      document.getElementById('wsCpu').textContent = s.total_cpu_cores;
      document.getElementById('wsRam').textContent = s.total_memory_gb;
      document.getElementById('wsCompleted').textContent = s.tasks_completed;

      const workers = await wRes.json();
      document.getElementById('workersTableBody').innerHTML = workers.map(w =>
        '<tr class="hover:bg-[#101827]/70"><td class="py-3 px-4"><div class="font-medium text-[#F4F3EF]">' + esc(w.name) + '</div><div class="font-mono-tabular text-[#929CAB]">' + esc(w.worker_id) + '</div></td><td class="py-3 px-4 text-[#D9E0E8]">' + esc(w.region) + '</td><td class="py-3 px-4 font-mono-tabular text-right">' + w.cpu_cores + '</td><td class="py-3 px-4 font-mono-tabular text-right">' + w.memory_gb + ' GB</td><td class="py-3 px-4 font-mono-tabular text-right">' + (w.has_gpu ? w.gpu_memory_gb + ' GB' : 'None') + '</td><td class="py-3 px-4 font-mono-tabular text-right">' + w.tasks_completed + '</td><td class="py-3 px-4 font-mono-tabular text-right text-emerald-400">' + esc(w.status) + '</td></tr>'
      ).join('');

      const dlq = dlqRes.ok ? await dlqRes.json() : [];
      document.getElementById('workerDlqList').innerHTML = dlq.length ? dlq.map(d =>
        '<div class="p-2.5 rounded bg-[#030509] border border-rose-900/50 flex justify-between gap-2"><div class="min-w-0"><div class="font-mono-tabular text-rose-300 truncate">' + esc(d.dlq_id) + '</div><div class="text-[#929CAB] truncate">' + esc(d.last_error) + '</div></div><button onclick="requeueDlqJob(\\'' + esc(d.dlq_id) + '\\')" class="text-[#C8A96B] hover:underline shrink-0">Requeue</button></div>'
      ).join('') : '<div class="text-[#929CAB]">Dead-letter queue is empty.</div>';

      renderMarketplaceGrid(await mRes.json());
    }

    async function requeueDlqJob(dlqId) {
      await fetch('/v1/workers/dlq/' + encodeURIComponent(dlqId) + '/requeue', { method: 'POST' });
      refreshMarketplaceAndWorkers();
    }

    async function searchMarketplace() {
      const q = document.getElementById('marketSearchInput').value.trim();
      const res = await fetch(q ? '/v1/marketplace?q=' + encodeURIComponent(q) : '/v1/marketplace');
      renderMarketplaceGrid(await res.json());
    }

    function renderMarketplaceGrid(items) {
      document.getElementById('marketplaceGrid').innerHTML = items.length ? items.map(m =>
        '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-5 flex flex-col justify-between space-y-3"><div><div class="text-sm font-semibold text-[#F4F3EF]">' + esc(m.name) + '</div><div class="text-xs text-[#929CAB] font-mono-tabular mt-1">' + esc(m.listing_type) + ' · v' + esc(m.version) + ' · ' + esc(m.publisher) + '</div><p class="text-xs text-[#D9E0E8] mt-2">' + esc(m.description) + '</p></div><div class="pt-3 border-t border-[#252F3D]/80 flex items-center justify-between text-xs"><span class="font-mono-tabular text-[#929CAB]">Review: ' + esc(m.security_review) + '</span><button onclick="installMarketListing(\\'' + esc(m.listing_id) + '\\')" class="text-[#C8A96B] hover:underline font-semibold">Install</button></div></div>'
      ).join('') : '<div class="text-xs text-[#929CAB]">No matching listings found.</div>';
    }

    async function installMarketListing(id) {
      await fetch('/v1/marketplace/' + encodeURIComponent(id) + '/install', { method: 'POST' });
      refreshMarketplaceAndWorkers();
    }

    function togglePublishPanel() { document.getElementById('publishPanel').classList.toggle('hidden'); }

    async function submitPublishListing(e) {
      e.preventDefault();
      const res = await fetch('/v1/marketplace', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: document.getElementById('pubName').value, listing_type: document.getElementById('pubType').value, description: document.getElementById('pubDesc').value, capabilities: document.getElementById('pubCaps').value.split(',').map(s => s.trim()).filter(Boolean) })
      });
      if (res.ok) { togglePublishPanel(); refreshMarketplaceAndWorkers(); }
    }

    // ---------- VIEW 12: DELIVERABLES & S3 ARTIFACTS ----------
    async function refreshArtifactsView() {
      const [stRes, listRes] = await Promise.all([fetch('/v1/artifacts/status'), fetch('/v1/artifacts')]);
      const st = await stRes.json();
      const arts = await listRes.json();
      document.getElementById('s3StatusBanner').textContent = 'Object Storage Backend: ' + (st.mode || 'local_filesystem') + ' · Bucket: ' + (st.bucket || 'local') + ' · Artifacts: ' + arts.length;
      document.getElementById('artifactsList').innerHTML = arts.length ? arts.map(a =>
        '<div class="p-3 rounded bg-[#030509] border border-[#252F3D] flex items-center justify-between gap-2"><div class="min-w-0"><div class="font-medium text-[#F4F3EF] truncate">' + esc(a.filename) + '</div><div class="font-mono-tabular text-[#929CAB]">' + esc(a.artifact_id) + ' · ' + esc(a.storage_backend) + ' · ' + esc(a.size_bytes) + ' B</div></div><a href="/v1/artifacts/' + encodeURIComponent(a.artifact_id) + '/download" class="px-3 py-1.5 rounded border border-[#252F3D] hover:bg-[#101827] text-[#C8A96B] shrink-0">Download</a></div>'
      ).join('') : '<div class="text-[#929CAB]">No artifacts stored yet. Persist a report from Collaborative Research or upload one on the left.</div>';
    }

    async function uploadCustomArtifact() {
      const filename = document.getElementById('artFilename').value.trim() || 'artifact.json';
      const rawText = document.getElementById('artContentText').value;
      const content_base64 = btoa(unescape(encodeURIComponent(rawText)));
      await fetch('/v1/artifacts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, content_type: 'application/json', content_base64 })
      });
      refreshArtifactsView();
    }

    // ---------- VIEW 13: MEMORY & RETENTION GOVERNANCE ----------
    async function refreshMemoryAndRetention() {
      const [memRes, polRes, runRes] = await Promise.all([
        fetch('/v1/memory'), fetch('/v1/admin/retention/policies'), fetch('/v1/admin/retention/runs?limit=15')
      ]);
      const memories = await memRes.json();
      const runs = runRes.ok ? await runRes.json() : [];

      document.getElementById('memoryEntriesList').innerHTML = memories.length ? memories.slice(0, 15).map(m =>
        '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D] flex justify-between gap-2"><div class="min-w-0"><div class="font-mono-tabular text-[#C8A96B]">[' + esc(m.scope) + '] ' + esc(m.key_name) + '</div><div class="text-[#929CAB] truncate">' + esc(JSON.stringify(m.value)) + '</div></div></div>'
      ).join('') : '<div class="text-[#929CAB]">No memory records yet.</div>';

      document.getElementById('retentionRunsList').innerHTML = runs.length ? runs.map(r =>
        '<div class="p-2 rounded bg-[#030509] border border-[#252F3D] flex justify-between font-mono-tabular"><span>' + esc(r.run_id) + (r.dry_run ? ' [dry-run]' : '') + '</span><span class="text-[#929CAB]">' + esc(r.completed_at.slice(0, 19)) + '</span></div>'
      ).join('') : '<div class="text-[#929CAB]">No retention sweeps recorded yet.</div>';
    }

    async function storeMemoryEntry() {
      const scope = document.getElementById('memScope').value;
      const owner_id = document.getElementById('memOwner').value.trim() || 'default';
      const key_name = document.getElementById('memKey').value.trim();
      const value = document.getElementById('memValue').value.trim();
      if (!key_name) return;
      await fetch('/v1/memory', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scope, owner_id, key_name, value }) });
      document.getElementById('memKey').value = '';
      refreshMemoryAndRetention();
    }

    async function saveRetentionPolicy() {
      const tenant_id = document.getElementById('retTenantId').value.trim() || 'default';
      const tasks_ttl_days = Number(document.getElementById('retTasksTtl').value || 90);
      const memory_ttl_days = Number(document.getElementById('retMemoryTtl').value || 30);
      const res = await fetch('/v1/admin/retention/policies', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant_id, tasks_ttl_days, memory_ttl_days, auto_purge_enabled: true }) });
      const out = document.getElementById('retentionSweepOutput');
      out.classList.remove('hidden'); out.textContent = JSON.stringify(await res.json(), null, 2);
      refreshMemoryAndRetention();
    }

    async function triggerRetentionSweep(dryRun) {
      const tenant_id = document.getElementById('retTenantId').value.trim() || undefined;
      const res = await fetch('/v1/admin/retention/sweep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant_id, dry_run: dryRun }) });
      const out = document.getElementById('retentionSweepOutput');
      out.classList.remove('hidden'); out.textContent = JSON.stringify(await res.json(), null, 2);
      refreshMemoryAndRetention();
    }

    async function executeTenantPurge(dryRun) {
      const tid = document.getElementById('purgeTenantInput').value.trim();
      if (!tid) return;
      const res = await fetch('/v1/admin/tenants/' + encodeURIComponent(tid) + '/purge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm_tenant_id: tid, dry_run: dryRun })
      });
      const out = document.getElementById('retentionSweepOutput');
      out.classList.remove('hidden'); out.textContent = JSON.stringify(await res.json(), null, 2);
      refreshMemoryAndRetention();
    }

    // ---------- VIEW 14: RBAC, TENANTS & PROMPT DEFENSE ----------
    async function refreshSecurityView() {
      const kRes = await fetch('/v1/security/keys');
      const keys = kRes.ok ? await kRes.json() : [];
      document.getElementById('rbacKeysList').innerHTML = keys.length ? keys.map(k =>
        '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D] flex items-center justify-between gap-2">' +
          '<div class="min-w-0"><span>' + esc(k.label) + ' <span class="text-[#C8A96B] font-mono-tabular">(' + esc(k.role) + ')</span></span>' +
          '<div class="text-[11px] font-mono-tabular text-[#929CAB] truncate">scopes=' + esc((k.scopes || ['*']).join(',')) + (k.expires_at ? (' · exp=' + esc(String(k.expires_at).slice(0, 10))) : '') + '</div></div>' +
          '<span class="font-mono-tabular text-[#929CAB] shrink-0">' + (k.active ? 'active' : 'revoked') + '</span>' +
        '</div>'
      ).join('') : '<div class="text-[#929CAB]">No scoped API keys issued yet.</div>';
    }

    async function issueNewRbacKey() {
      const label = document.getElementById('newKeyLabel').value.trim();
      const role = document.getElementById('newKeyRole').value;
      const scopesRaw = (document.getElementById('newKeyScopes')?.value || '').trim();
      const expiryRaw = Number(document.getElementById('newKeyExpiryDays')?.value || 0);
      if (!label) return;
      const payload = { label, role };
      if (scopesRaw) payload.scopes = scopesRaw.split(',').map(s => s.trim()).filter(Boolean);
      if (expiryRaw > 0) payload.expires_in_days = expiryRaw;
      const res = await fetch('/v1/security/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json();
      const banner = document.getElementById('issuedKeyBanner');
      if (res.ok) {
        banner.classList.remove('hidden');
        banner.textContent = 'Issued key (copy now): ' + data.raw_key;
        document.getElementById('newKeyLabel').value = '';
        refreshSecurityView();
      }
    }

    async function runPromptInjectionScan() {
      const text = document.getElementById('promptScanInput').value;
      const res = await fetch('/v1/security/scan-prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      document.getElementById('promptScanOutput').textContent = JSON.stringify(await res.json(), null, 2);
    }

    // ---------- VIEW 15: MULTI-REGION CLUSTER & LIVE OPS ----------
    let activeEventSource = null;
    let liveEventsBuffer = [];

    function renderLiveEvents() {
      const container = document.getElementById('liveEventsFeed');
      if (!container) return;
      if (!liveEventsBuffer.length) {
        container.innerHTML = '<div class="text-[#929CAB]">No events captured yet.</div>';
        return;
      }
      container.innerHTML = liveEventsBuffer.slice(0, 30).map(ev =>
        '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D] space-y-1"><div class="flex justify-between gap-2"><span class="font-mono-tabular text-[#C8A96B]">' + esc(ev.type) + '</span><span class="font-mono-tabular text-[#929CAB]">' + esc((ev.timestamp || '').slice(11, 19)) + '</span></div><div class="text-[#D9E0E8]">' + esc(ev.summary) + '</div><div class="text-[#929CAB] font-mono-tabular">actor=' + esc(ev.actor) + ' · target=' + esc(ev.target_id) + '</div></div>'
      ).join('');
    }

    function connectEventStream() {
      if (activeEventSource) return;
      const es = new EventSource('/v1/events/stream');
      activeEventSource = es;
      const statusEl = document.getElementById('sseStatusText');
      const btnEl = document.getElementById('sseToggleBtn');
      if (statusEl) statusEl.textContent = 'Connecting...';
      if (btnEl) btnEl.textContent = 'Pause';
      es.addEventListener('connected', () => { if (statusEl) statusEl.textContent = 'Connected (SSE Live)'; });
      es.addEventListener('iuin_event', msg => {
        try {
          liveEventsBuffer.unshift(JSON.parse(msg.data));
          if (liveEventsBuffer.length > 50) liveEventsBuffer.length = 50;
          renderLiveEvents();
        } catch (_) {}
      });
      es.onerror = () => { if (statusEl) statusEl.textContent = 'Reconnecting...'; };
    }

    function disconnectEventStream() {
      if (activeEventSource) { activeEventSource.close(); activeEventSource = null; }
      const statusEl = document.getElementById('sseStatusText');
      const btnEl = document.getElementById('sseToggleBtn');
      if (statusEl) statusEl.textContent = 'Paused';
      if (btnEl) btnEl.textContent = 'Connect';
    }

    function toggleEventStream() { if (activeEventSource) disconnectEventStream(); else connectEventStream(); }

    async function refreshDeveloperView() {
      try {
        const [mRes, clusterRes, eventsRes] = await Promise.all([
          fetch('/v1/metrics'), fetch('/v1/cluster/status'), fetch('/v1/events/recent?limit=25')
        ]);
        if (mRes.ok) {
          const metrics = await mRes.json();
          document.getElementById('opsMetricsGrid').innerHTML =
            '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-4"><div class="text-xs text-[#929CAB]">Requests Served</div><div class="text-2xl font-bold font-mono-tabular text-[#F4F3EF] mt-1">' + esc(metrics.total_requests) + '</div></div>' +
            '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-4"><div class="text-xs text-[#929CAB]">Error Rate</div><div class="text-2xl font-bold font-mono-tabular text-[#F4F3EF] mt-1">' + esc(((metrics.error_rate || 0) * 100).toFixed(2)) + '%</div></div>' +
            '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-4"><div class="text-xs text-[#929CAB]">Heap Used</div><div class="text-2xl font-bold font-mono-tabular text-[#F4F3EF] mt-1">' + esc(metrics.process_memory_mb?.heap_used) + ' MB</div></div>' +
            '<div class="bg-[#101827] border border-[#252F3D] rounded-[14px] p-4"><div class="text-xs text-[#929CAB]">Tasks / Nodes</div><div class="text-2xl font-bold font-mono-tabular text-[#C8A96B] mt-1">' + esc(metrics.storage?.record_counts?.tasks) + ' / ' + esc(metrics.storage?.record_counts?.nodes) + '</div></div>';
        }
        if (clusterRes.ok) {
          const c = await clusterRes.json();
          const stageEl = document.getElementById('clusterDeploymentStage');
          if (stageEl) stageEl.textContent = (c.region || 'us-central1') + ' · ' + (c.deployment_stage || 'unknown');
          const storageSchemaVer = c.active_primary_storage?.schema_version ?? c.active_primary_storage?.migrations_applied?.length ?? 10;
          const sqliteRow = '<div class="p-2.5 rounded bg-[#030509] border border-emerald-500/30 flex items-center justify-between gap-2"><div><div class="font-medium text-[#F4F3EF]">sqlite_wal (Primary Local)</div><div class="text-[#929CAB]">schema v' + esc(storageSchemaVer) + '</div></div><span class="font-mono-tabular text-emerald-400">active</span></div>';
          const externalRows = (c.external_backends || []).map(b =>
            '<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D] flex items-center justify-between gap-2"><div class="min-w-0"><div class="font-medium text-[#D9E0E8]">' + esc(b.backend) + '</div><div class="text-[#929CAB] truncate">' + esc(b.detail) + '</div></div><span class="font-mono-tabular text-[#929CAB] shrink-0">' + esc(b.status) + '</span></div>'
          ).join('');
          const sbx = c.sandbox_sidecar;
          const sidecarRow = sbx ? ('<div class="p-2.5 rounded bg-[#030509] border border-[#252F3D] flex items-center justify-between gap-2"><div class="min-w-0"><div class="font-medium text-[#D9E0E8]">sandbox_sidecar</div><div class="text-[#929CAB] truncate">circuit=' + esc(sbx.circuit_state || 'closed') + ' · fallback=' + esc(Boolean(sbx.fallback_on_open)) + '</div></div><span class="font-mono-tabular text-[#929CAB] shrink-0">' + (sbx.configured ? 'configured' : 'local') + '</span></div>') : '';
          document.getElementById('clusterBackendsList').innerHTML = sqliteRow + externalRows + sidecarRow;
          const flags = c.environment_flags || {};
          document.getElementById('clusterEnvFlags').innerHTML = Object.keys(flags).map(k =>
            '<div class="p-2 rounded bg-[#030509] border border-[#252F3D] flex justify-between"><span class="text-[#929CAB] font-mono-tabular">' + esc(k) + '</span><span class="font-mono-tabular text-[#C8A96B]">' + esc(flags[k]) + '</span></div>'
          ).join('');
        }
        if (eventsRes.ok) { liveEventsBuffer = await eventsRes.json(); renderLiveEvents(); }
        connectEventStream();
      } catch (_) {}
    }

    async function probeClusterReady() {
      const box = document.getElementById('clusterReadyOutput');
      if (!box) return;
      box.classList.remove('hidden');
      box.textContent = 'Probing /ready...';
      try {
        const res = await fetch('/ready');
        const data = await res.json();
        const checks = data.checks || {};
        box.textContent = 'HTTP ' + res.status + ' (' + (data.status || 'unknown') + ') · strict=' + Boolean(data.strict_cluster_readiness) + ' · sqlite=' + esc(checks.sqlite_storage) + ' · pg=' + esc(checks.postgres) + ' · redis=' + esc(checks.redis) + ' · sidecar=' + esc(checks.sandbox_sidecar);
      } catch (err) {
        box.textContent = 'Readiness probe failed: ' + err.message;
      }
    }

    async function loadPostgresSchemaPreview() {
      const box = document.getElementById('pgSchemaPreviewBox');
      box.classList.remove('hidden');
      const res = await fetch('/v1/cluster/schema');
      const data = await res.json();
      box.textContent = data.sql || JSON.stringify(data, null, 2);
    }

    let cdScrollRaf = null;
    function updateCelestialScrollProgress() {
      const bar = document.getElementById('cdScrollProgress');
      if (!bar) return;
      const doc = document.documentElement;
      const scrollTop = window.scrollY || doc.scrollTop || 0;
      const maxScroll = Math.max(1, doc.scrollHeight - doc.clientHeight);
      const pct = Math.min(100, Math.max(0, (scrollTop / maxScroll) * 100));
      bar.style.width = pct.toFixed(2) + '%';
    }
    window.addEventListener('scroll', () => {
      if (cdScrollRaf) return;
      cdScrollRaf = requestAnimationFrame(() => {
        cdScrollRaf = null;
        updateCelestialScrollProgress();
      });
    }, { passive: true });
    updateCelestialScrollProgress();

    loadSystemSummary();`;
}
