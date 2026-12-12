import assert from 'node:assert/strict';
import test from 'node:test';
import refineHandler from '../api/refine.ts';
import vercelHandler from '../api/index.ts';
import { createApp } from '../server.ts';
import type { AnalysisResult, ClarificationAnswer } from '../src/types/brief.ts';
import { evaluateBriefCompleteness } from '../src/utils/completeness.ts';
import { buildPdfFilename, buildPdfReportModel, buildProjectBriefPdf } from '../src/utils/pdfExport.ts';
import { computeRefinementDiff } from '../src/utils/refinementDiff.ts';
import {
  AnalyzerError,
  refineProjectBrief,
  validateAndSanitizeAnalysis,
  validateAndSanitizeRefinement,
} from './analyzer.ts';
import { locateVerbatimSpan } from './verification.ts';

function makeBaseAnalysis(overrides: Partial<AnalysisResult> = {}): AnalysisResult {
  return {
    sufficient_detail: true,
    sufficiency_note: 'Confirmed dental clinic website with online appointment booking.',
    confirmed_requirements: [
      {
        id: 'conf-1',
        category: 'Feature',
        requirement: 'Include online appointment booking.',
        evidence: 'online appointment booking',
      },
      {
        id: 'conf-2',
        category: 'Feature',
        requirement: 'Include a contact form.',
        evidence: 'contact form',
      },
    ],
    unclear_requirements: [
      {
        id: 'unc-1',
        term_or_phrase: 'modern',
        issue_type: 'vague',
        explanation: 'Subjective visual style.',
        evidence: 'modern website',
      },
    ],
    contradictions: [],
    missing_decisions: [
      {
        id: 'miss-1',
        area: 'Budget',
        description: 'No approved budget range provided.',
        why_it_matters: 'Determines technical scope and delivery approach.',
        priority: 'High',
      },
      {
        id: 'miss-2',
        area: 'Timeline',
        description: 'No target launch date provided.',
        why_it_matters: 'Required to plan sprints and milestones.',
        priority: 'High',
      },
    ],
    project_brief: {
      project_title: 'Dental Clinic Website',
      project_summary: 'A website for a dental clinic with online appointment booking and a contact form.',
      project_objectives: ['Enable patients to book appointments online'],
      target_audience: 'To be confirmed',
      platform_and_scope: 'Website',
      confirmed_features: ['Online appointment booking', 'Contact form'],
      timeline_and_deadline: 'To be confirmed',
      budget: 'To be confirmed',
      content_and_assets: 'To be confirmed',
      responsibilities: 'To be confirmed',
      acceptance_criteria: 'To be confirmed',
    },
    deliverables_checklist: [
      {
        id: 'del-1',
        title: 'Online appointment booking',
        details: 'Confirmed booking workflow.',
        evidence: 'online appointment booking',
        checked: false,
      },
    ],
    client_questions: [
      {
        id: 'q-1',
        priority: 'High',
        category: 'Budget',
        question: 'What is your approved budget range for this website?',
        reason: 'Missing budget decision.',
      },
      {
        id: 'q-2',
        priority: 'High',
        category: 'Timeline',
        question: 'What target launch date are you aiming for?',
        reason: 'ASAP is not a concrete deadline.',
      },
    ],
    ...overrides,
  };
}

test('1. Evidence verification locates exact spans, catches unsupported assumptions, and auto-reclassifies questionable items to Unclear', () => {
  const requestText =
    'We need a website with online appointment booking and maybe a loyalty rewards portal if possible. Also include a contact form.';

  const span = locateVerbatimSpan('online appointment booking', requestText);
  assert.ok(span);
  assert.equal(requestText.slice(span.start, span.end), 'online appointment booking');

  const rawWithAssumptions = makeBaseAnalysis({
    confirmed_requirements: [
      {
        id: 'conf-1',
        category: 'Feature',
        requirement: 'Include online appointment booking.',
        evidence: 'online appointment booking',
      },
      {
        // Hedged / speculative wording MUST be automatically reclassified to Unclear
        id: 'conf-2',
        category: 'Feature',
        requirement: 'Build a loyalty rewards portal.',
        evidence: 'maybe a loyalty rewards portal if possible',
      },
      {
        // Unsupported vendor assumption (Stripe not in requestText) MUST be reclassified
        id: 'conf-3',
        category: 'Integration',
        requirement: 'Process patient deposits using Stripe checkout on the contact form.',
        evidence: 'contact form',
      },
    ],
    unclear_requirements: [],
    deliverables_checklist: [
      {
        id: 'del-1',
        title: 'Online appointment booking',
        details: 'Confirmed booking flow',
        evidence: 'online appointment booking',
        checked: false,
      },
      {
        // Deliverable tracing only to reclassified loyalty portal must be pruned cleanly
        id: 'del-2',
        title: 'Loyalty rewards portal',
        details: 'Rewards points portal',
        evidence: 'maybe a loyalty rewards portal if possible',
        checked: false,
      },
    ],
    project_brief: {
      ...makeBaseAnalysis().project_brief,
      // Hallucinated budget/timeline without cues in requestText must be forced back to "To be confirmed"
      budget: '$15,000 fixed price',
      timeline_and_deadline: '6 weeks',
    },
  });

  const verified = validateAndSanitizeAnalysis(rawWithAssumptions, requestText);

  assert.equal(verified.confirmed_requirements.length, 1);
  assert.equal(verified.confirmed_requirements[0].evidence, 'online appointment booking');
  assert.equal(verified.confirmed_requirements[0].evidence_verified, true);
  assert.equal(verified.confirmed_requirements[0].source, 'original_request');
  assert.deepEqual(verified.confirmed_requirements[0].evidence_span, span);

  // Both speculative loyalty portal and assumed Stripe integration were reclassified to Unclear
  const reclassified = verified.unclear_requirements.filter(
    (u) => u.reclassified_from_confirmed === true
  );
  assert.equal(reclassified.length, 2);
  assert.ok(reclassified.some((u) => u.issue_type === 'unsupported_assumption'));

  // Orphaned deliverable from reclassified item pruned; valid deliverable kept
  assert.equal(verified.deliverables_checklist.length, 1);
  assert.equal(verified.deliverables_checklist[0].title, 'Online appointment booking');

  // Unbacked brief fields forced back to "To be confirmed"
  assert.equal(verified.project_brief.budget, 'To be confirmed');
  assert.equal(verified.project_brief.timeline_and_deadline, 'To be confirmed');

  assert.ok(verified.verification_summary);
  assert.equal(verified.verification_summary.reclassified_to_unclear_count, 2);
  assert.equal(verified.verification_summary.unsupported_assumptions_caught, 2);
  assert.equal(verified.verification_summary.brief_fields_enforced_tbc, 2);
});

test('2. Deterministic scanners detect contradictory requirements and ambiguous statements even if omitted by AI', () => {
  const conflictingRequest =
    'We want a purely static website with no login required, where subscribers log in to a personal dashboard and manage database storage. Please keep it super fast, scalable, and deliver ASAP, etc.';

  const aiMissedGaps = makeBaseAnalysis({
    confirmed_requirements: [
      {
        id: 'conf-1',
        category: 'Platform',
        requirement: 'Deliver a website for subscribers.',
        evidence: 'subscribers',
      },
    ],
    unclear_requirements: [],
    contradictions: [],
    deliverables_checklist: [],
  });

  const verified = validateAndSanitizeAnalysis(aiMissedGaps, conflictingRequest);

  // Deterministic contradiction scanner catches auth conflict AND static-vs-database conflict
  assert.ok(verified.contradictions.length >= 2);
  for (const contra of verified.contradictions) {
    assert.ok(locateVerbatimSpan(contra.evidence_a, conflictingRequest));
    assert.ok(locateVerbatimSpan(contra.evidence_b, conflictingRequest));
  }

  // Deterministic ambiguous scanner flags ASAP, fast, scalable, etc.
  const flaggedTerms = verified.unclear_requirements.map((u) => u.term_or_phrase.toLowerCase());
  assert.ok(flaggedTerms.some((t) => t.includes('asap')));
  assert.ok(flaggedTerms.some((t) => t.includes('fast')));
  assert.ok(flaggedTerms.some((t) => t.includes('scalable')));
  assert.ok(flaggedTerms.some((t) => t.includes('etc')));
  for (const unclear of verified.unclear_requirements) {
    assert.ok(unclear.explanation.length > 10);
    assert.ok(unclear.clarification_needed && unclear.clarification_needed.length > 10);
    assert.ok(locateVerbatimSpan(unclear.evidence, conflictingRequest));
  }
});

test('3. Interactive refinement verifies clarification evidence, preserves original traceability, keeps unanswered fields TBC, and computes accurate diff', async () => {
  const originalRequest =
    'We need a modern website for our dental clinic with online appointment booking and a contact form. Launch ASAP.';
  const previous = makeBaseAnalysis();

  const clarifications: ClarificationAnswer[] = [
    {
      question_id: 'q-1',
      question: 'What is your approved budget range for this website?',
      answer: 'Our approved budget is $12,000 USD.',
      category: 'Budget',
      priority: 'High',
    },
  ];

  // Simulate refined Gemini output answering Budget while leaving Timeline unanswered
  const refinedPayload: AnalysisResult = {
    ...previous,
    confirmed_requirements: [
      ...previous.confirmed_requirements,
      {
        id: 'conf-3',
        category: 'Budget',
        requirement: 'Approved project budget is $12,000 USD.',
        evidence: 'approved budget is $12,000 USD',
      },
    ],
    missing_decisions: previous.missing_decisions.filter((m) => m.area !== 'Budget'),
    project_brief: {
      ...previous.project_brief,
      budget: '$12,000 USD',
      // Timeline still unanswered -> remains To be confirmed
      timeline_and_deadline: 'To be confirmed',
    },
    client_questions: previous.client_questions.filter((q) => q.id !== 'q-1'),
  };

  const { analysis: refined } = await refineProjectBrief(
    {
      originalRequest,
      previousAnalysis: previous,
      clarifications,
    },
    {
      generateFn: async () => JSON.stringify(refinedPayload),
      cacheTtlMs: 0,
    }
  );

  // Original confirmed items still trace to original_request; new item traces to clarification answer
  assert.equal(refined.confirmed_requirements.length, 3);
  assert.equal(refined.confirmed_requirements[0].source, 'original_request');
  assert.equal(refined.confirmed_requirements[2].source, 'clarification');
  assert.equal(refined.confirmed_requirements[2].source_question_id, 'q-1');
  assert.equal(refined.project_brief.budget, '$12,000 USD');
  assert.equal(refined.project_brief.timeline_and_deadline, 'To be confirmed');

  // Verify diff accurately reports field transition from TBC -> confirmed and score gain
  const diff = computeRefinementDiff(previous, refined);
  assert.equal(diff.hasChanges, true);
  assert.equal(diff.briefFieldChanges.length, 1);
  assert.equal(diff.briefFieldChanges[0].field, 'budget');
  assert.equal(diff.briefFieldChanges[0].resolvedFromTbc, true);
  assert.equal(diff.newlyConfirmedRequirements.length, 1);
  assert.equal(diff.resolvedMissingCount, 1);
  assert.ok(diff.completenessDelta > 0);

  // Fabricated evidence during refinement MUST still fail validation
  const fabricatedRefinement: AnalysisResult = {
    ...refinedPayload,
    confirmed_requirements: [
      ...refinedPayload.confirmed_requirements,
      {
        id: 'conf-fake',
        category: 'Timeline',
        requirement: 'Launch on December 1st.',
        evidence: 'launch must happen on December 1st',
      },
    ],
  };

  assert.throws(
    () => validateAndSanitizeRefinement(fabricatedRefinement, originalRequest, clarifications),
    (err: unknown) =>
      err instanceof AnalyzerError &&
      err.status === 502 &&
      err.code === 'EVIDENCE_VALIDATION_FAILED'
  );
});

test('4. POST /api/refine validates input, rejects invalid payloads, handles API failures safely, and wires Vercel api/refine.ts', async () => {
  assert.strictEqual(refineHandler, vercelHandler);

  let mode: 'ok' | 'quota' = 'ok';
  const expectedRefined = makeBaseAnalysis({
    project_brief: {
      ...makeBaseAnalysis().project_brief,
      budget: '$12,000 USD',
    },
  });

  const app = await createApp({
    attachFrontend: false,
    fastApiBackendUrl: '',
    rateLimitMaxRequests: 10,
    rateLimitWindowMs: 60_000,
    refineFn: async () => {
      if (mode === 'quota') {
        throw new AnalyzerError(
          'Gemini API per-minute request limit (RPM) was reached. Please wait about 15 seconds and try again.',
          429,
          'RATE_LIMIT_RPM',
          { retryAfterSeconds: 15, quotaCategory: 'rpm' }
        );
      }
      return { analysis: expectedRefined, model: 'gemini-3.5-flash-lite' };
    },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 4a. Reject empty clarifications array with HTTP 400 VALIDATION_ERROR
    const emptyRes = await fetch(`${baseUrl}/api/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        original_request: 'We need a dental clinic website.',
        previous_analysis: makeBaseAnalysis(),
        clarifications: [],
      }),
    });
    assert.equal(emptyRes.status, 400);
    const emptyBody = (await emptyRes.json()) as { code: string; error: string };
    assert.equal(emptyBody.code, 'VALIDATION_ERROR');

    // 4b. Reject malformed JSON with HTTP 400 INVALID_JSON
    const malformedRes = await fetch(`${baseUrl}/api/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"original_request":',
    });
    assert.equal(malformedRes.status, 400);
    const malformedBody = (await malformedRes.json()) as { code: string };
    assert.equal(malformedBody.code, 'INVALID_JSON');

    // 4c. Happy path returns refined analysis and meta
    mode = 'ok';
    const okRes = await fetch(`${baseUrl}/api/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        original_request: 'We need a dental clinic website with online appointment booking.',
        previous_analysis: makeBaseAnalysis(),
        clarifications: [
          {
            question_id: 'q-1',
            question: 'What is your budget?',
            answer: 'Approved budget is $12,000 USD.',
          },
        ],
      }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as {
      analysis: AnalysisResult;
      meta: { model: string; clarifications_applied: number; refined_at: string };
    };
    assert.equal(okBody.analysis.project_brief.budget, '$12,000 USD');
    assert.equal(okBody.meta.clarifications_applied, 1);
    assert.equal(okBody.meta.model, 'gemini-3.5-flash-lite');

    // 4d. Safe quota failure handling returns 429 + Retry-After header
    mode = 'quota';
    const quotaRes = await fetch(`${baseUrl}/api/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        original_request: 'We need a dental clinic website with online appointment booking.',
        previous_analysis: makeBaseAnalysis(),
        clarifications: [
          {
            question_id: 'q-1',
            question: 'What is your budget?',
            answer: 'Approved budget is $12,000 USD.',
          },
        ],
      }),
    });
    assert.equal(quotaRes.status, 429);
    assert.equal(quotaRes.headers.get('retry-after'), '15');
    const quotaBody = (await quotaRes.json()) as { code: string; error: string };
    assert.equal(quotaBody.code, 'RATE_LIMIT_RPM');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('5. Completeness assessment never awards points for unconfirmed placeholders and flags blockers accurately', () => {
  const emptyTbcAnalysis: AnalysisResult = {
    sufficient_detail: false,
    sufficiency_note: 'No concrete details provided.',
    confirmed_requirements: [],
    unclear_requirements: [
      {
        id: 'unc-1',
        term_or_phrase: 'something nice',
        issue_type: 'vague',
        explanation: 'Completely subjective.',
        evidence: 'something nice',
      },
    ],
    contradictions: [],
    missing_decisions: [
      {
        id: 'miss-1',
        area: 'Budget',
        description: 'No budget.',
        why_it_matters: 'Cannot estimate.',
        priority: 'High',
      },
    ],
    project_brief: {
      project_title: 'To be confirmed',
      project_summary: 'TBD',
      project_objectives: ['To be confirmed'],
      target_audience: 'Not specified',
      platform_and_scope: 'To be confirmed',
      confirmed_features: ['TBD'],
      timeline_and_deadline: 'To be confirmed',
      budget: 'N/A',
      content_and_assets: 'To be confirmed',
      responsibilities: 'To be confirmed',
      acceptance_criteria: 'To be confirmed',
    },
    deliverables_checklist: [],
    client_questions: [
      {
        id: 'q-1',
        priority: 'High',
        category: 'Scope',
        question: 'What product do you want to build?',
        reason: 'Missing core scope.',
      },
    ],
  };

  const emptyAssessment = evaluateBriefCompleteness(emptyTbcAnalysis);
  assert.equal(emptyAssessment.score, 0);
  assert.equal(emptyAssessment.status, 'Incomplete');
  assert.equal(emptyAssessment.confirmed_criteria_count, 0);
  assert.equal(emptyAssessment.critical_unanswered_questions.length, 1);
  assert.ok(emptyAssessment.incomplete_reasons.length >= 3);

  // Fully confirmed brief with zero blockers reaches Ready for Sign-off (100%)
  const completeAnalysis: AnalysisResult = {
    sufficient_detail: true,
    sufficiency_note: 'Complete specification confirmed.',
    confirmed_requirements: [
      {
        id: 'conf-1',
        category: 'Feature',
        requirement: 'Online appointment booking for dental patients.',
        evidence: 'online appointment booking',
      },
    ],
    unclear_requirements: [],
    contradictions: [],
    missing_decisions: [],
    project_brief: {
      project_title: 'BrightSmile Dental Portal',
      project_summary: 'Responsive clinic website with online appointment booking and contact form.',
      project_objectives: ['Increase online patient bookings'],
      target_audience: 'Local dental patients aged 25-65',
      platform_and_scope: 'Responsive web application (desktop and mobile browsers)',
      confirmed_features: ['Online appointment booking', 'Contact form'],
      timeline_and_deadline: 'Launch by October 15, 2026',
      budget: '$12,000 USD fixed budget',
      content_and_assets: 'Client supplies brand logo, clinic photos, and service copy',
      responsibilities: 'Agency handles design and build; client handles final UAT sign-off',
      acceptance_criteria: 'Zero critical bugs, mobile Lighthouse >= 90, booking emails verified',
    },
    deliverables_checklist: [
      {
        id: 'del-1',
        title: 'Online appointment booking flow',
        details: 'Confirmed patient booking module',
        evidence: 'online appointment booking',
        checked: false,
      },
    ],
    client_questions: [],
  };

  const fullAssessment = evaluateBriefCompleteness(completeAnalysis);
  assert.equal(fullAssessment.score, 100);
  assert.equal(fullAssessment.status, 'Ready for Sign-off');
  assert.equal(fullAssessment.incomplete_reasons.length, 0);

  // Adding a contradiction blocks Ready for Sign-off even if all brief fields are populated
  const conflictedComplete = evaluateBriefCompleteness({
    ...completeAnalysis,
    contradictions: [
      {
        id: 'contra-1',
        description: 'Conflicting login requirements.',
        evidence_a: 'no login required',
        evidence_b: 'patient account login',
      },
    ],
  });
  assert.notEqual(conflictedComplete.status, 'Ready for Sign-off');
  assert.ok(conflictedComplete.score < 95);
  assert.ok(
    conflictedComplete.incomplete_reasons.some((r) => /contradictory/i.test(r))
  );
});

test('6. PDF export builds complete report model and generates a valid binary PDF document with all required sections', () => {
  const analysis = makeBaseAnalysis({
    contradictions: [
      {
        id: 'contra-1',
        description: 'Conflicting authentication requirements.',
        evidence_a: 'no login',
        evidence_b: 'patient login portal',
      },
    ],
  });

  const fixedTimestamp = '2026-12-12T10:30:00.000Z';
  const model = buildPdfReportModel(analysis, { generatedAt: fixedTimestamp });

  assert.equal(model.projectTitle, 'Dental Clinic Website');
  assert.equal(model.projectObjectives.length, 1);
  assert.equal(model.confirmedRequirements.length, 2);
  assert.equal(model.contradictions.length, 1);
  assert.equal(model.unclearRequirements.length, 1);
  assert.equal(model.missingDecisions.length, 2);
  assert.equal(model.deliverablesChecklist.length, 1);
  assert.equal(model.prioritizedQuestions.length, 2);
  assert.equal(model.generatedAtIso, fixedTimestamp);
  assert.match(model.generatedDateDisplay, /2026/);
  assert.ok(model.completeness.incomplete_reasons.length > 0);

  const { doc, filename } = buildProjectBriefPdf(analysis, { generatedAt: fixedTimestamp });
  assert.equal(filename, buildPdfFilename('Dental Clinic Website', fixedTimestamp));
  assert.equal(filename, 'BriefReady-dental-clinic-website-2026-12-12.pdf');

  const pdfBytes = new Uint8Array(doc.output('arraybuffer'));
  const header = new TextDecoder('ascii').decode(pdfBytes.slice(0, 8));
  assert.match(header, /^%PDF-1\./);
  assert.ok(pdfBytes.byteLength > 2000, 'Expected substantial multi-section PDF payload');
  assert.ok(doc.getNumberOfPages() >= 1);
});
