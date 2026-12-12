import { jsPDF } from 'jspdf';
import type {
  AnalysisResult,
  ClarificationAnswer,
  ClientQuestion,
  CompletenessAssessment,
  ConfirmedRequirement,
  ContradictionItem,
  DeliverableItem,
  MissingDecision,
  UnclearRequirement,
} from '../types/brief.ts';
import {
  evaluateBriefCompleteness,
  getConfirmedObjectives,
  isConfirmedBriefValue,
} from './completeness.ts';

export interface PdfReportModel {
  generatedAtIso: string;
  generatedDateDisplay: string;
  projectTitle: string;
  projectSummary: string;
  projectObjectives: string[];
  confirmedScopeFields: Array<{ label: string; value: string; confirmed: boolean }>;
  confirmedFeatures: string[];
  confirmedRequirements: ConfirmedRequirement[];
  contradictions: ContradictionItem[];
  unclearRequirements: UnclearRequirement[];
  missingDecisions: MissingDecision[];
  deliverablesChecklist: DeliverableItem[];
  prioritizedQuestions: ClientQuestion[];
  completeness: CompletenessAssessment;
  appliedClarifications: ClarificationAnswer[];
}

const PRIORITY_ORDER: Record<string, number> = {
  High: 0,
  Medium: 1,
  Low: 2,
};

export function formatReadableDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function safeField(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : 'To be confirmed';
}

/**
 * Builds the canonical, strictly-confirmed report model shared by BOTH the on-screen
 * PDF Report Preview and the downloadable jsPDF document so preview and file always match 1:1.
 */
export function buildPdfReportModel(
  analysis: AnalysisResult,
  options: {
    generatedAt?: string;
    appliedClarifications?: ClarificationAnswer[];
  } = {}
): PdfReportModel {
  const generatedAtIso = options.generatedAt ?? new Date().toISOString();
  const completeness = evaluateBriefCompleteness(analysis, generatedAtIso);
  const brief = analysis.project_brief;

  const projectObjectives = getConfirmedObjectives(analysis);
  const confirmedFeatures = brief.confirmed_features
    .map((f) => f.trim())
    .filter((f) => isConfirmedBriefValue(f));

  const confirmedScopeFields = [
    { label: 'Target Audience', value: safeField(brief.target_audience) },
    { label: 'Platform & Scope', value: safeField(brief.platform_and_scope) },
    { label: 'Timeline & Deadline', value: safeField(brief.timeline_and_deadline) },
    { label: 'Budget', value: safeField(brief.budget) },
    { label: 'Content & Brand Assets', value: safeField(brief.content_and_assets) },
    { label: 'Roles & Responsibilities', value: safeField(brief.responsibilities) },
    { label: 'Acceptance Criteria', value: safeField(brief.acceptance_criteria) },
  ].map((entry) => ({
    ...entry,
    confirmed: isConfirmedBriefValue(entry.value),
  }));

  const prioritizedQuestions = [...analysis.client_questions].sort(
    (a, b) => (PRIORITY_ORDER[a.priority] ?? 3) - (PRIORITY_ORDER[b.priority] ?? 3)
  );

  // Deduplicate unclear items that overlap contradictions
  const contraQuotes = analysis.contradictions.flatMap((c) => [
    c.evidence_a.trim().replace(/\s+/g, ' ').toLowerCase(),
    c.evidence_b.trim().replace(/\s+/g, ' ').toLowerCase(),
  ]);
  const unclearRequirements = analysis.unclear_requirements.filter((item) => {
    if (item.issue_type !== 'contradictory' || contraQuotes.length === 0) return true;
    const ev = item.evidence.trim().replace(/\s+/g, ' ').toLowerCase();
    return !contraQuotes.some((cq) => cq && (cq.includes(ev) || ev.includes(cq)));
  });

  return {
    generatedAtIso,
    generatedDateDisplay: formatReadableDate(generatedAtIso),
    projectTitle: safeField(brief.project_title),
    projectSummary: safeField(brief.project_summary),
    projectObjectives,
    confirmedScopeFields,
    confirmedFeatures,
    confirmedRequirements: analysis.confirmed_requirements,
    contradictions: analysis.contradictions,
    unclearRequirements,
    missingDecisions: analysis.missing_decisions,
    deliverablesChecklist: analysis.deliverables_checklist,
    prioritizedQuestions,
    completeness,
    appliedClarifications: options.appliedClarifications ?? [],
  };
}

export function buildPdfFilename(projectTitle: string, generatedAtIso: string): string {
  const slug = projectTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const datePart = generatedAtIso.slice(0, 10) || 'report';
  return `BriefReady-${slug && slug !== 'to-be-confirmed' ? slug : 'project-brief'}-${datePart}.pdf`;
}

/**
 * Normalizes smart quotes / em-dashes / bullet glyphs to ASCII-safe equivalents
 * for standard jsPDF Helvetica fonts so characters never render garbled.
 */
function pdfSafeText(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00B7/g, '|')
    .replace(/\u2022/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

/**
 * Generates a real, multi-page vector PDF using jsPDF containing every required
 * BriefReady report section, completeness assessment, and generation date.
 */
export function buildProjectBriefPdf(
  analysis: AnalysisResult,
  options: {
    generatedAt?: string;
    appliedClarifications?: ClarificationAnswer[];
  } = {}
): { doc: jsPDF; filename: string; model: PdfReportModel } {
  const model = buildPdfReportModel(analysis, options);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 48;
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 56;
  let cursorY = 48;

  const COLORS = {
    ink: [15, 23, 42] as [number, number, number],
    body: [51, 65, 85] as [number, number, number],
    muted: [100, 116, 139] as [number, number, number],
    border: [226, 232, 240] as [number, number, number],
    accent: [67, 56, 202] as [number, number, number],
    emerald: [5, 150, 105] as [number, number, number],
    amber: [180, 83, 9] as [number, number, number],
    rose: [190, 18, 60] as [number, number, number],
    surface: [248, 250, 252] as [number, number, number],
  };

  const ensureSpace = (neededPt: number) => {
    if (cursorY + neededPt > bottomLimit) {
      doc.addPage();
      cursorY = 52;
    }
  };

  const writeWrapped = (
    text: string,
    opts: {
      fontSize?: number;
      fontStyle?: 'normal' | 'bold' | 'italic';
      color?: [number, number, number];
      indent?: number;
      lineHeight?: number;
      gapAfter?: number;
    } = {}
  ) => {
    const fontSize = opts.fontSize ?? 10;
    const lineHeight = opts.lineHeight ?? fontSize * 1.42;
    const indent = opts.indent ?? 0;
    const color = opts.color ?? COLORS.body;

    doc.setFont('helvetica', opts.fontStyle ?? 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);

    const lines = doc.splitTextToSize(pdfSafeText(text), contentWidth - indent) as string[];
    for (const line of lines) {
      ensureSpace(lineHeight);
      doc.text(line, marginX + indent, cursorY);
      cursorY += lineHeight;
    }
    if (opts.gapAfter) {
      cursorY += opts.gapAfter;
    }
  };

  const writeSectionHeading = (indexLabel: string, title: string, subtitle?: string) => {
    ensureSpace(48);
    cursorY += 8;
    doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
    doc.setLineWidth(0.75);
    doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
    cursorY += 18;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(COLORS.accent[0], COLORS.accent[1], COLORS.accent[2]);
    doc.text(pdfSafeText(indexLabel), marginX, cursorY);
    cursorY += 14;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(COLORS.ink[0], COLORS.ink[1], COLORS.ink[2]);
    doc.text(pdfSafeText(title), marginX, cursorY);
    cursorY += 16;

    if (subtitle) {
      writeWrapped(subtitle, { fontSize: 9, color: COLORS.muted, gapAfter: 8 });
    } else {
      cursorY += 4;
    }
  };

  // --- DOCUMENT HEADER ---
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 88, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(165, 180, 252);
  doc.text('BRIEFREADY  |  EVIDENCE-BASED PROJECT BRIEF REPORT', marginX, 34);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(255, 255, 255);
  const headerTitle = doc.splitTextToSize(pdfSafeText(model.projectTitle), contentWidth - 150) as string[];
  doc.text(headerTitle[0] || 'Project Brief', marginX, 58);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text(
    pdfSafeText(`Generated ${model.generatedDateDisplay}`),
    pageWidth - marginX,
    34,
    { align: 'right' }
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(
    pdfSafeText(`Completeness: ${model.completeness.score}% (${model.completeness.status})`),
    pageWidth - marginX,
    58,
    { align: 'right' }
  );

  cursorY = 112;

  // --- 01. PROJECT SUMMARY & OBJECTIVES ---
  writeSectionHeading(
    '01. EXECUTIVE OVERVIEW',
    'Project Title, Summary & Objectives',
    'Derived strictly from explicitly confirmed information.'
  );

  writeWrapped(`Project Title: ${model.projectTitle}`, {
    fontSize: 10.5,
    fontStyle: 'bold',
    color: COLORS.ink,
    gapAfter: 6,
  });

  writeWrapped(model.projectSummary, {
    fontSize: 10,
    color: isConfirmedBriefValue(model.projectSummary) ? COLORS.body : COLORS.amber,
    fontStyle: isConfirmedBriefValue(model.projectSummary) ? 'normal' : 'italic',
    gapAfter: 10,
  });

  writeWrapped('Project Objectives (Confirmed)', {
    fontSize: 10,
    fontStyle: 'bold',
    color: COLORS.ink,
    gapAfter: 4,
  });

  if (model.projectObjectives.length === 0) {
    writeWrapped(
      'To be confirmed - No explicit project objectives were stated in the verified client input.',
      { fontSize: 9.5, fontStyle: 'italic', color: COLORS.amber, indent: 8, gapAfter: 8 }
    );
  } else {
    model.projectObjectives.forEach((objective, idx) => {
      writeWrapped(`${idx + 1}. ${objective}`, {
        fontSize: 9.5,
        color: COLORS.body,
        indent: 8,
        gapAfter: 3,
      });
    });
    cursorY += 4;
  }

  // --- 02. COMPLETENESS ASSESSMENT ---
  writeSectionHeading(
    '02. READINESS EVALUATION',
    'Completeness Assessment',
    'Evaluated strictly against confirmed brief fields, unresolved ambiguities, contradictions, and critical unanswered questions.'
  );

  const comp = model.completeness;
  writeWrapped(
    `Score: ${comp.score}/100  |  Status: ${comp.status}  |  Confirmed Criteria: ${comp.confirmed_criteria_count}/${comp.total_criteria_count}`,
    { fontSize: 10, fontStyle: 'bold', color: COLORS.ink, gapAfter: 4 }
  );
  writeWrapped(
    `Unresolved Items: ${comp.unresolved_unclear_count} unclear, ${comp.unresolved_contradictions_count} contradiction(s), ${comp.unresolved_missing_count} missing decision(s), ${comp.critical_unanswered_questions.length} critical unanswered question(s).`,
    { fontSize: 9.5, color: COLORS.body, gapAfter: 8 }
  );

  if (comp.incomplete_reasons.length > 0) {
    writeWrapped('Why This Brief Is Incomplete:', {
      fontSize: 9.5,
      fontStyle: 'bold',
      color: COLORS.rose,
      gapAfter: 3,
    });
    for (const reason of comp.incomplete_reasons) {
      writeWrapped(`- ${reason}`, {
        fontSize: 9.5,
        color: COLORS.body,
        indent: 8,
        gapAfter: 3,
      });
    }
    cursorY += 4;
  } else {
    writeWrapped('All core brief areas are confirmed with no active contradictions or critical blockers.', {
      fontSize: 9.5,
      color: COLORS.emerald,
      gapAfter: 6,
    });
  }

  if (comp.critical_unanswered_questions.length > 0) {
    writeWrapped('Critical Unanswered Questions (High Priority):', {
      fontSize: 9.5,
      fontStyle: 'bold',
      color: COLORS.ink,
      gapAfter: 3,
    });
    comp.critical_unanswered_questions.forEach((q, idx) => {
      writeWrapped(`${idx + 1}. [${q.category}] ${q.question}`, {
        fontSize: 9.5,
        color: COLORS.rose,
        indent: 8,
        gapAfter: 3,
      });
    });
    cursorY += 4;
  }

  // --- 03. CONFIRMED REQUIREMENTS ---
  writeSectionHeading(
    '03. VERIFIED EVIDENCE',
    `Confirmed Requirements (${model.confirmedRequirements.length})`,
    'Every confirmed requirement is traced to a verbatim quote from the original request or submitted clarification answers.'
  );

  if (model.confirmedRequirements.length === 0) {
    writeWrapped('No explicitly confirmed requirements were verified in the current input.', {
      fontSize: 9.5,
      fontStyle: 'italic',
      color: COLORS.amber,
      gapAfter: 8,
    });
  } else {
    model.confirmedRequirements.forEach((req, idx) => {
      ensureSpace(42);
      const sourceLabel =
        req.source === 'clarification' ? 'Clarification Answer' : 'Original Request';
      writeWrapped(
        `${String(idx + 1).padStart(2, '0')}. [${req.category} | ${sourceLabel}] ${req.requirement}`,
        { fontSize: 9.5, fontStyle: 'bold', color: COLORS.ink, gapAfter: 2 }
      );
      writeWrapped(`Evidence: "${req.evidence}"`, {
        fontSize: 9,
        fontStyle: 'italic',
        color: COLORS.muted,
        indent: 14,
        gapAfter: 6,
      });
    });
  }

  // --- 04. UNCLEAR, CONTRADICTORY & MISSING REQUIREMENTS ---
  writeSectionHeading(
    '04. GAPS & RISK REGISTER',
    'Unclear Requirements, Contradictions & Missing Decisions',
    'Items below cannot be treated as confirmed scope until clarified with the client.'
  );

  if (model.contradictions.length > 0) {
    writeWrapped(`Contradictory Requirements (${model.contradictions.length})`, {
      fontSize: 10,
      fontStyle: 'bold',
      color: COLORS.rose,
      gapAfter: 4,
    });
    model.contradictions.forEach((contra, idx) => {
      ensureSpace(46);
      writeWrapped(`${idx + 1}. ${contra.description}`, {
        fontSize: 9.5,
        fontStyle: 'bold',
        color: COLORS.ink,
        indent: 6,
        gapAfter: 2,
      });
      writeWrapped(`Statement A: "${contra.evidence_a}"`, {
        fontSize: 9,
        fontStyle: 'italic',
        color: COLORS.muted,
        indent: 14,
        gapAfter: 2,
      });
      writeWrapped(`Statement B: "${contra.evidence_b}"`, {
        fontSize: 9,
        fontStyle: 'italic',
        color: COLORS.muted,
        indent: 14,
        gapAfter: 6,
      });
    });
  }

  writeWrapped(`Unclear & Ambiguous Requirements (${model.unclearRequirements.length})`, {
    fontSize: 10,
    fontStyle: 'bold',
    color: COLORS.amber,
    gapAfter: 4,
  });
  if (model.unclearRequirements.length === 0) {
    writeWrapped('No unclear or ambiguous statements currently open.', {
      fontSize: 9.5,
      color: COLORS.muted,
      indent: 6,
      gapAfter: 6,
    });
  } else {
    model.unclearRequirements.forEach((item, idx) => {
      ensureSpace(44);
      writeWrapped(
        `${idx + 1}. "${item.term_or_phrase}" (${item.issue_type.replace(/_/g, ' ')}) - ${item.explanation}`,
        { fontSize: 9.5, color: COLORS.ink, indent: 6, gapAfter: 2 }
      );
      if (item.clarification_needed) {
        writeWrapped(`Clarification needed: ${item.clarification_needed}`, {
          fontSize: 9,
          color: COLORS.body,
          indent: 14,
          gapAfter: 2,
        });
      }
      writeWrapped(`Evidence: "${item.evidence}"`, {
        fontSize: 9,
        fontStyle: 'italic',
        color: COLORS.muted,
        indent: 14,
        gapAfter: 6,
      });
    });
  }

  writeWrapped(`Missing Decisions (${model.missingDecisions.length})`, {
    fontSize: 10,
    fontStyle: 'bold',
    color: COLORS.accent,
    gapAfter: 4,
  });
  if (model.missingDecisions.length === 0) {
    writeWrapped('No critical missing decisions currently open.', {
      fontSize: 9.5,
      color: COLORS.muted,
      indent: 6,
      gapAfter: 6,
    });
  } else {
    model.missingDecisions.forEach((miss, idx) => {
      ensureSpace(38);
      writeWrapped(`${idx + 1}. [${miss.priority} Priority | ${miss.area}] ${miss.description}`, {
        fontSize: 9.5,
        fontStyle: 'bold',
        color: COLORS.ink,
        indent: 6,
        gapAfter: 2,
      });
      writeWrapped(`Impact: ${miss.why_it_matters}`, {
        fontSize: 9,
        color: COLORS.muted,
        indent: 14,
        gapAfter: 6,
      });
    });
  }

  // --- 05. CONFIRMED PROJECT SCOPE ---
  writeSectionHeading(
    '05. PROJECT SCOPE (CONFIRMED ONLY)',
    'Structured Scope Specification',
    'Unconfirmed fields remain explicitly labeled "To be confirmed" and are never invented.'
  );

  for (const field of model.confirmedScopeFields) {
    ensureSpace(28);
    writeWrapped(`${field.label}:`, {
      fontSize: 9.5,
      fontStyle: 'bold',
      color: COLORS.ink,
      gapAfter: 1,
    });
    writeWrapped(field.value, {
      fontSize: 9.5,
      fontStyle: field.confirmed ? 'normal' : 'italic',
      color: field.confirmed ? COLORS.body : COLORS.amber,
      indent: 10,
      gapAfter: 6,
    });
  }

  writeWrapped(`Confirmed Features (${model.confirmedFeatures.length}):`, {
    fontSize: 9.5,
    fontStyle: 'bold',
    color: COLORS.ink,
    gapAfter: 3,
  });
  if (model.confirmedFeatures.length === 0) {
    writeWrapped('To be confirmed - No explicit features confirmed yet.', {
      fontSize: 9.5,
      fontStyle: 'italic',
      color: COLORS.amber,
      indent: 10,
      gapAfter: 6,
    });
  } else {
    model.confirmedFeatures.forEach((feat, idx) => {
      writeWrapped(`${idx + 1}. ${feat}`, {
        fontSize: 9.5,
        color: COLORS.body,
        indent: 10,
        gapAfter: 3,
      });
    });
    cursorY += 4;
  }

  // --- 06. DELIVERABLES CHECKLIST ---
  writeSectionHeading(
    '06. DELIVERABLES',
    `Deliverables Checklist (${model.deliverablesChecklist.length})`,
    'Every generated deliverable traces to confirmed project requirements.'
  );

  if (model.deliverablesChecklist.length === 0) {
    writeWrapped('No confirmed deliverables yet. Confirm core scope with the client before committing.', {
      fontSize: 9.5,
      fontStyle: 'italic',
      color: COLORS.amber,
      gapAfter: 8,
    });
  } else {
    model.deliverablesChecklist.forEach((del) => {
      ensureSpace(38);
      const mark = del.checked ? '[x]' : '[ ]';
      writeWrapped(`${mark} ${del.title}${del.details.trim() ? ` - ${del.details.trim()}` : ''}`, {
        fontSize: 9.5,
        fontStyle: 'bold',
        color: COLORS.ink,
        gapAfter: 2,
      });
      writeWrapped(
        del.evidence.trim()
          ? `Evidence: "${del.evidence.trim()}"`
          : 'Source: Added manually during review',
        { fontSize: 9, fontStyle: 'italic', color: COLORS.muted, indent: 14, gapAfter: 6 }
      );
    });
  }

  // --- 07. PRIORITIZED CLIENT CLARIFICATION QUESTIONS ---
  writeSectionHeading(
    '07. CLIENT FOLLOW-UP',
    `Prioritized Client Clarification Questions (${model.prioritizedQuestions.length})`,
    'Ordered High to Low priority for client alignment.'
  );

  if (model.prioritizedQuestions.length === 0) {
    writeWrapped('No open client clarification questions.', {
      fontSize: 9.5,
      color: COLORS.emerald,
      gapAfter: 8,
    });
  } else {
    model.prioritizedQuestions.forEach((q, idx) => {
      ensureSpace(38);
      writeWrapped(`${idx + 1}. [${q.priority} Priority | ${q.category}] ${q.question}`, {
        fontSize: 9.5,
        fontStyle: 'bold',
        color: q.priority === 'High' ? COLORS.rose : COLORS.ink,
        gapAfter: 2,
      });
      if (q.reason.trim()) {
        writeWrapped(`Context: ${q.reason.trim()}`, {
          fontSize: 9,
          color: COLORS.muted,
          indent: 14,
          gapAfter: 6,
        });
      }
    });
  }

  // --- PAGE FOOTERS ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
    doc.setLineWidth(0.5);
    doc.line(marginX, pageHeight - 38, pageWidth - marginX, pageHeight - 38);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
    doc.text(
      pdfSafeText(`BriefReady Project Brief  |  Generated ${model.generatedDateDisplay}`),
      marginX,
      pageHeight - 24
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 24, {
      align: 'right',
    });
  }

  const filename = buildPdfFilename(model.projectTitle, model.generatedAtIso);
  return { doc, filename, model };
}

export function downloadProjectBriefPdf(
  analysis: AnalysisResult,
  options: {
    generatedAt?: string;
    appliedClarifications?: ClarificationAnswer[];
  } = {}
): string {
  const { doc, filename } = buildProjectBriefPdf(analysis, options);
  doc.save(filename);
  return filename;
}
