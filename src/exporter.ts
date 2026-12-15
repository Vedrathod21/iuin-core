import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  AlignmentType,
} from 'docx';
import PDFDocument from 'pdfkit';
import { CombinedReport } from './types.js';

function makeDocxTable(headers: string[], rows: string[][]): Table {
  const border = { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' };
  const borders = { top: border, bottom: border, left: border, right: border };

  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map(
      (h) =>
        new TableCell({
          borders,
          shading: { fill: '0F172A' },
          children: [
            new Paragraph({
              children: [new TextRun({ text: h, bold: true, color: 'F8FAFC', size: 18 })],
            }),
          ],
        })
    ),
  });

  const dataRows = rows.map(
    (row) =>
      new TableRow({
        children: row.map(
          (cell) =>
            new TableCell({
              borders,
              children: [
                new Paragraph({
                  children: [new TextRun({ text: cell || '-', size: 18, color: '1E293B' })],
                }),
              ],
            })
        ),
      })
  );

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [headerRow, ...dataRows],
  });
}

function heading1(text: string): Paragraph {
  return new Paragraph({
    text,
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 320, after: 120 },
  });
}

function heading2(text: string): Paragraph {
  return new Paragraph({
    text,
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 220, after: 80 },
  });
}

function bodyPara(text: string): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text, size: 20, color: '1E293B' })],
    spacing: { after: 100 },
  });
}

function bulletPara(text: string): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text, size: 20, color: '1E293B' })],
    bullet: { level: 0 },
    spacing: { after: 60 },
  });
}

export async function generateReportDocx(report: CombinedReport): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [];

  // Cover Page
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 1200, after: 200 },
      children: [
        new TextRun({
          text: 'INFINITY UNIVERSAL INTELLIGENCE NETWORK (IUIN)',
          bold: true,
          size: 24,
          color: 'B45309',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: report.title,
          bold: true,
          size: 44,
          color: '0F172A',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 400 },
      children: [
        new TextRun({
          text: `Task ID: ${report.task_id} · Status: ${report.status.toUpperCase()} · Verification: ${report.human_review_status || 'UNVERIFIED'}`,
          size: 20,
          color: '475569',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 800 },
      children: [
        new TextRun({
          text: `${report.brand} · Engine: ${report.uamie?.engine_version || 'IUIN Core v0.3'} (${report.execution_mode || 'prototype'})`,
          size: 18,
          color: '64748B',
        }),
      ],
    })
  );

  // 1. Project Overview & Executive Summary
  children.push(heading1('1. Project Overview & Executive Summary'));
  if (report.question) {
    children.push(bodyPara(`Research Objective: ${report.question}`));
  }
  if (report.available_resources) {
    children.push(bodyPara(`Available Resources: ${report.available_resources}`));
  }
  if (report.additional_requirements) {
    children.push(bodyPara(`Additional Requirements: ${report.additional_requirements}`));
  }
  children.push(bodyPara(report.executive_summary));

  if (report.final_outcome) {
    children.push(heading2(`Final Desired Outcome (${report.final_outcome.status})`));
    children.push(bodyPara(report.final_outcome.synthesized_solution));
    if (report.final_outcome.connected_pipeline_stages?.length) {
      children.push(
        makeDocxTable(
          ['Pipeline Stage', 'Participating Nodes', 'Status'],
          report.final_outcome.connected_pipeline_stages.map((st) => [
            st.stage,
            st.nodes.join(', '),
            st.status,
          ])
        )
      );
    }
    if (report.final_outcome.action_checklist?.length) {
      children.push(bodyPara('Actionable Execution Checklist:'));
      for (const item of report.final_outcome.action_checklist) {
        children.push(bulletPara(item));
      }
    }
  }

  // 2. Multi-Model Independent Comparison
  children.push(heading1('2. Three-Model Independent Findings & Comparison'));
  if (report.model_results.length > 0) {
    children.push(
      makeDocxTable(
        ['Node ID', 'Model', 'Status', 'Key Findings', 'Key Risks'],
        report.model_results.map((m) => [
          m.node_id,
          m.model_name,
          m.status,
          m.findings.slice(0, 3).join('; '),
          m.risks.slice(0, 2).join('; '),
        ])
      )
    );
  }
  if (report.comparison) {
    children.push(
      heading2(`Cross-Model Agreement Score: ${report.comparison.agreement_score}`)
    );
    children.push(bodyPara('Common Agreements:'));
    for (const c of report.comparison.common_findings) {
      children.push(bulletPara(c));
    }
    if (report.comparison.conflicts.length > 0) {
      children.push(bodyPara('Disagreements & Open Tensions:'));
      for (const conf of report.comparison.conflicts) {
        children.push(bulletPara(conf));
      }
    }
  }

  // 3. UAMIE Professional Organization & Missing Roles
  if (report.uamie) {
    const u = report.uamie;

    children.push(heading1('3. Dynamic Professional Organization & Missing Capabilities'));
    if (u.central_intelligence_office.length > 0) {
      children.push(heading2('3.1 Central Intelligence Office Assignments'));
      children.push(
        makeDocxTable(
          ['Coordinating Role', 'Assigned To', 'Coordination Scope'],
          u.central_intelligence_office.map((c) => [c.office_role, c.assigned_to, c.coordination_scope])
        )
      );
    }

    if (u.professional_team.length > 0) {
      children.push(heading2('3.2 Professional Capability Matrix'));
      children.push(
        makeDocxTable(
          ['Profession', 'Department', 'Primary Specialization', 'Key Deliverables'],
          u.professional_team.map((p) => [
            p.profession,
            p.department,
            p.primary_specialization,
            p.deliverables.join('; '),
          ])
        )
      );
    }

    if (u.missing_professions.length > 0) {
      children.push(heading2('3.3 Missing Profession Discovery'));
      children.push(
        makeDocxTable(
          ['Missing Role', 'Tier', 'Department', 'Reason & Handling'],
          u.missing_professions.map((m) => [
            m.role,
            m.priority,
            m.department,
            `${m.reason} (${m.handling})`,
          ])
        )
      );
    }

    // 4. Work Breakdown Structure & Parallel Tracks
    children.push(heading1('4. Work Breakdown Structure (WBS) & Parallel Workflows'));
    if (u.parallel_tracks.length > 0) {
      children.push(
        makeDocxTable(
          ['Track ID', 'Track Name', 'Professions / Nodes', 'Subtasks', 'Parallel'],
          u.parallel_tracks.map((t) => [
            t.track_id,
            t.name,
            t.professions.join(', '),
            t.subtask_ids.join(', '),
            t.can_run_in_parallel ? 'Yes' : 'Sequential Gate',
          ])
        )
      );
    }
    if (u.wbs_tasks.length > 0) {
      children.push(heading2('4.1 Detailed Work Packages'));
      children.push(
        makeDocxTable(
          ['Task ID', 'Task Name', 'Assigned Role', 'Track', 'Verification Method'],
          u.wbs_tasks.map((w) => [
            w.task_id,
            w.task_name,
            w.assigned_profession,
            w.parallel_track,
            w.verification_method,
          ])
        )
      );
    }

    // 5. Innovation Lab, Simulation Lab & Scenarios A-D
    children.push(heading1('5. Innovation Lab, Simulation & Scenario Comparison'));
    if (u.innovation_lab.length > 0) {
      children.push(heading2('5.1 Innovation Proposals'));
      children.push(
        makeDocxTable(
          ['Innovation', 'Feasibility', 'Concept', 'Validation Requirements'],
          u.innovation_lab.map((inv) => [
            inv.innovation_name,
            inv.feasibility,
            inv.concept,
            inv.validation_requirements,
          ])
        )
      );
    }
    if (u.simulation_lab.length > 0) {
      children.push(heading2('5.2 What-If Simulation Scenarios'));
      children.push(
        makeDocxTable(
          ['ID', 'Condition', 'Expected Behavior', 'Potential Failure & Mitigation'],
          u.simulation_lab.map((sim) => [
            sim.scenario_id,
            `${sim.condition_type} (${sim.impact} impact)`,
            sim.expected_behavior,
            `${sim.potential_failure} -> Mitigation: ${sim.mitigation}`,
          ])
        )
      );
    }
    if (u.scenarios.length > 0) {
      children.push(heading2('5.3 Scenario Development (A–D Comparison)'));
      children.push(
        makeDocxTable(
          ['Tier', 'Title', 'Feasibility / Perf / Cost / Energy', 'Complexity & Scalability'],
          u.scenarios.map((s) => [
            s.tier,
            s.title,
            `${s.feasibility_score} / ${s.performance_score} / ${s.cost_efficiency_score} / ${s.energy_efficiency_score}`,
            `${s.complexity} — ${s.scalability}`,
          ])
        )
      );
    }

    // 6. Tech Integration, Knowledge Graph & Audit
    children.push(heading1('6. Tech & Energy Intelligence, Knowledge Graph & Quality Audit'));
    for (const t of u.tech_and_energy_intelligence.technology_integrations) {
      children.push(bulletPara(`Tech Integration: ${t}`));
    }
    for (const e of u.tech_and_energy_intelligence.energy_and_efficiency) {
      children.push(bulletPara(`Energy & Efficiency: ${e}`));
    }

    if (u.knowledge_graph.length > 0) {
      children.push(heading2('6.1 Knowledge Graph Relationships'));
      for (const kg of u.knowledge_graph.slice(0, 15)) {
        children.push(bulletPara(`${kg.source} —[${kg.relation}]→ ${kg.target}`));
      }
    }

    if (u.audit_report.length > 0) {
      children.push(heading2('6.2 Independent Audit Findings'));
      children.push(
        makeDocxTable(
          ['Perspective', 'Severity', 'Finding', 'Recommended Correction'],
          u.audit_report.map((a) => [a.perspective, a.severity, a.finding, a.recommended_correction])
        )
      );
    }

    if (u.decision_evidence_matrix.length > 0) {
      children.push(heading2('6.3 Decision & Evidence Traceability'));
      children.push(
        makeDocxTable(
          ['ID', 'Selected Option', 'Evidence Class', 'Status'],
          u.decision_evidence_matrix.map((d) => [
            d.decision_id,
            d.selected_option,
            d.evidence_classification,
            d.review_status,
          ])
        )
      );
    }

    if (u.quality_control_gate.length > 0) {
      children.push(heading2('6.4 Final Quality Control Gate'));
      children.push(
        makeDocxTable(
          ['Deliverable', 'Status', 'Owner', 'Notes'],
          u.quality_control_gate.map((q) => [q.deliverable, q.status, q.owner_role, q.notes])
        )
      );
    }

    if (u.methodologies_selected.length > 0) {
      children.push(heading2('6.5 Selected Engineering Methodologies'));
      children.push(
        makeDocxTable(
          ['Methodology', 'Selection Rationale'],
          u.methodologies_selected.map((m) => [m.name, m.rationale])
        )
      );
    }

    if (u.meta_review) {
      children.push(heading2('6.6 Meta-Intelligence Review & Improvement Plan'));
      children.push(bodyPara(`Workflow Efficiency: ${u.meta_review.workflow_efficiency}`));
      children.push(bodyPara(`Output Compatibility: ${u.meta_review.output_compatibility}`));
      for (const imp of u.meta_review.justified_improvements) {
        children.push(bulletPara(`Justified Improvement: ${imp}`));
      }
    }

    if (u.scenarios.length > 0) {
      children.push(heading2('6.7 Collaborative Architecture & Analytical Scenario Chart (Estimated)'));
      children.push(
        bodyPara(
          'Flow: [User Request] -> [UICP Gateway] -> [Planning & Research Agents] -> [3 Model Nodes + Domain Nodes (Parallel)] -> [Verification & Audit] -> [Human Review Gate] -> [DOCX/PDF]'
        )
      );
      for (const s of u.scenarios) {
        const bar = (val: number) => '█'.repeat(Math.max(1, Math.round(val / 10))).padEnd(10, '░');
        children.push(
          bulletPara(
            `${s.tier}: Feasibility [${bar(s.feasibility_score)} ${s.feasibility_score}%] | Perf [${bar(s.performance_score)} ${s.performance_score}%] | Cost Eff [${bar(s.cost_efficiency_score)} ${s.cost_efficiency_score}%] | Energy [${bar(s.energy_efficiency_score)} ${s.energy_efficiency_score}%]`
          )
        );
      }
    }

    if (u.feature_intelligence) {
      children.push(heading2('6.8 Feature Intelligence Assessment'));
      for (const ef of u.feature_intelligence.existing_features) {
        children.push(bulletPara(`Existing: ${ef}`));
      }
      for (const mf of u.feature_intelligence.missing_features) {
        children.push(bulletPara(`Missing / Gap: ${mf}`));
      }
      for (const adv of u.feature_intelligence.advanced_opportunities) {
        children.push(bulletPara(`Advanced Opportunity: ${adv}`));
      }
    }

    if (u.response_summary) {
      children.push(heading2('6.9 Integrated Response Summary'));
      children.push(bodyPara(`Departments Activated: ${u.response_summary.departments_activated.join(', ')}`));
      for (const kd of u.response_summary.key_developments) {
        children.push(bulletPara(`Development: ${kd}`));
      }
      children.push(bodyPara(`Next Opportunity: ${u.response_summary.next_development_opportunity}`));
    }
  }

  // 7. Reproducibility & Limitations
  children.push(heading1('7. Reproducibility & Limitations'));
  if (report.reproducibility) {
    children.push(
      bodyPara(
        `Input SHA-256 Digest: ${report.reproducibility.input_hash} | Participating Nodes: ${report.reproducibility.participating_nodes.join(', ')}`
      )
    );
  }
  for (const lim of report.limitations) {
    children.push(bulletPara(lim));
  }

  const doc = new Document({
    sections: [{ children }],
  });

  return Packer.toBuffer(doc);
}

export async function generateReportPdf(report: CombinedReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const addSectionTitle = (title: string) => {
      doc.moveDown(0.8);
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#0F172A').text(title);
      doc.moveTo(48, doc.y + 2).lineTo(547, doc.y + 2).strokeColor('#CBD5E1').stroke();
      doc.moveDown(0.4);
    };

    const addBody = (text: string) => {
      doc.font('Helvetica').fontSize(9.5).fillColor('#1E293B').text(text, { lineGap: 2 });
    };

    const addBullet = (text: string) => {
      doc.font('Helvetica').fontSize(9.5).fillColor('#1E293B').text(`• ${text}`, { indent: 12, lineGap: 2 });
    };

    // Header / Cover block
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#B45309').text('INFINITY UNIVERSAL INTELLIGENCE NETWORK (IUIN)');
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#0F172A').text(report.title);
    doc.moveDown(0.3);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#475569')
      .text(
        `Task ID: ${report.task_id}  |  Status: ${report.status.toUpperCase()}  |  Review: ${report.human_review_status || 'UNVERIFIED'}  |  Mode: ${report.execution_mode || 'prototype'}`
      );
    doc.moveDown(0.5);

    addSectionTitle('1. Executive Summary & Scope');
    if (report.question) addBody(`Objective: ${report.question}`);
    if (report.available_resources) addBody(`Resources: ${report.available_resources}`);
    addBody(report.executive_summary);

    if (report.final_outcome) {
      doc.moveDown(0.3);
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor('#065F46')
        .text(`Final Desired Outcome [${report.final_outcome.status}]:`);
      addBody(report.final_outcome.synthesized_solution);
      for (const st of report.final_outcome.connected_pipeline_stages || []) {
        addBullet(`${st.stage} (${st.status}): ${st.nodes.join(', ')}`);
      }
      for (const item of report.final_outcome.action_checklist || []) {
        addBullet(`Action: ${item}`);
      }
    }

    addSectionTitle('2. Three-Model Independent Analysis');
    for (const m of report.model_results) {
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A').text(`${m.model_name} [${m.node_id}] — ${m.status}`);
      for (const f of m.findings.slice(0, 3)) {
        addBullet(f);
      }
      doc.moveDown(0.3);
    }
    if (report.comparison) {
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor('#0F172A')
        .text(`Agreement Score: ${report.comparison.agreement_score}`);
      for (const c of report.comparison.common_findings.slice(0, 4)) {
        addBullet(`Shared: ${c}`);
      }
      for (const c of report.comparison.conflicts.slice(0, 3)) {
        addBullet(`Tension: ${c}`);
      }
    }

    if (report.uamie) {
      const u = report.uamie;

      addSectionTitle('3. Dynamic Professional Organization & Missing Roles');
      for (const p of u.professional_team) {
        addBullet(`${p.profession} (${p.department}) — ${p.primary_specialization}`);
      }
      if (u.missing_professions.length > 0) {
        doc.moveDown(0.3);
        doc.font('Helvetica-Bold').fontSize(10).fillColor('#92400E').text('Discovered Missing Professions:');
        for (const m of u.missing_professions) {
          addBullet(`[${m.priority}] ${m.role}: ${m.reason}`);
        }
      }

      addSectionTitle('4. Work Breakdown Structure & Parallel Tracks');
      for (const t of u.parallel_tracks) {
        addBullet(`${t.track_id}: ${t.name} (${t.can_run_in_parallel ? 'Parallel' : 'Sequential'})`);
      }
      for (const w of u.wbs_tasks) {
        addBullet(`${w.task_id} ${w.task_name} -> ${w.assigned_profession} [${w.verification_method}]`);
      }

      addSectionTitle('5. Innovation Lab, Simulations & Scenarios A–D');
      for (const inv of u.innovation_lab) {
        addBullet(`[${inv.feasibility}] ${inv.innovation_name}: ${inv.concept}`);
      }
      for (const sim of u.simulation_lab) {
        addBullet(`${sim.scenario_id} (${sim.condition_type}, ${sim.impact} impact): ${sim.mitigation}`);
      }
      for (const sc of u.scenarios) {
        addBullet(
          `${sc.tier} — ${sc.title} (Feasibility ${sc.feasibility_score}, Perf ${sc.performance_score}, Cost ${sc.cost_efficiency_score}, Energy ${sc.energy_efficiency_score})`
        );
      }

      addSectionTitle('6. Audit Findings, Meta-Review & Quality Gate');
      for (const a of u.audit_report) {
        addBullet(`[${a.severity}] ${a.perspective}: ${a.finding} -> ${a.recommended_correction}`);
      }
      for (const q of u.quality_control_gate) {
        addBullet(`${q.deliverable}: ${q.status} (${q.owner_role})`);
      }
      if (u.methodologies_selected.length > 0) {
        doc.moveDown(0.3);
        doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A').text('Methodologies Selected:');
        for (const m of u.methodologies_selected) {
          addBullet(`${m.name}: ${m.rationale}`);
        }
      }
      if (u.meta_review) {
        doc.moveDown(0.3);
        doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A').text('Meta-Intelligence Review & Architecture Flow:');
        addBody('Flow: User -> UICP -> Agents -> [3 Models + Domains Parallel] -> Verification/Audit -> Human Gate -> Deliverables');
        addBody(`Efficiency: ${u.meta_review.workflow_efficiency}`);
        for (const imp of u.meta_review.justified_improvements) {
          addBullet(`Improvement: ${imp}`);
        }
      }
      if (u.feature_intelligence) {
        doc.moveDown(0.2);
        doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A').text('Feature Intelligence:');
        for (const adv of u.feature_intelligence.advanced_opportunities) {
          addBullet(`Opportunity: ${adv}`);
        }
      }
      if (u.response_summary) {
        doc.moveDown(0.2);
        doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A').text('Next Development Opportunity:');
        addBody(u.response_summary.next_development_opportunity);
      }
    }

    addSectionTitle('7. Reproducibility & Limitations');
    if (report.reproducibility) {
      addBody(
        `SHA-256 Digest: ${report.reproducibility.input_hash} | Nodes: ${report.reproducibility.participating_nodes.join(', ')}`
      );
    }
    for (const lim of report.limitations) {
      addBullet(lim);
    }

    doc.end();
  });
}
