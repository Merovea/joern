import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { cliMain, fileExists, readText, ROOT, toPosix, violationsToError } from './lib.mjs';

const REQUIRED_HEADINGS = [
  '## Overview',
  '## Problem',
  '## Goals',
  '## Non-goals',
  '## Open questions',
  '## Glossary',
  '## Critical user journeys',
  '## Technical plan',
  '## Alternatives considered',
  '## Non-functional requirements',
  '## Detailed Implementation Plan',
  '## Verification Plan',
  '## EGM Review'
];

const OLD_REPORTS = [
  '01_zoom_out_report.md',
  '01_inventive_catalyst_report.md',
  '02_comprehension_report.md',
  '03a_design_critic.md',
  '03b_structural.md',
  '03c_style.md',
  '03_critic_report.md',
  '04_intermediate_zoom_out_report.md',
  '05a_implementation_readiness.md',
  '05b_codebase_details.md',
  '05c_style.md',
  '05_implementation_readiness_report.md',
  '00_consolidated_review_report.md'
];

const DEEP_REPORTS = [
  '01_zoom_out_report.md',
  '01_inventive_catalyst_report.md',
  '02_comprehension_report.md',
  '03a_design_critic.md',
  '03b_structural.md',
  '03c_style.md',
  '05a_implementation_readiness.md',
  '06_revision_review.md',
  '06b_readiness_review.md',
  '06c_final_review.md',
  '07_pr_readiness_review.md',
  '00_consolidated_review_report.md'
];

const PLANS = [
  { plan: 'docs/plans/joern-guardrails.md', dir: 'docs/plans/joern-guardrails-reviews', reports: OLD_REPORTS },
  { plan: 'docs/plans/joern-deep-pr-checks.md', dir: 'docs/plans/joern-deep-pr-checks-reviews', reports: DEEP_REPORTS },
  {
    plan: 'docs/plans/joern-coverage-95.md',
    dir: 'docs/plans/joern-coverage-95-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '00_consolidated_review_report.md'
    ]
  },
  {
    plan: 'docs/plans/joern-rust-port-contracts.md',
    dir: 'docs/plans/joern-rust-port-contracts-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '08_confirmation_review.md',
      '00_consolidated_review_report.md'
    ]
  },
  {
    plan: 'docs/plans/joern-rust-provider.md',
    dir: 'docs/plans/joern-rust-provider-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '00_consolidated_review_report.md'
    ]
  }
,
  {
    plan: 'docs/plans/joern-rust-querydb-oracle.md',
    dir: 'docs/plans/joern-rust-querydb-oracle-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '00_consolidated_review_report.md'
    ]
  },
  {
    plan: 'docs/plans/joern-rust-live-differential.md',
    dir: 'docs/plans/joern-rust-live-differential-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '08_confirmation_review.md',
      '00_consolidated_review_report.md'
    ]
  },
  {
    plan: 'docs/plans/joern-rust-differential-lanes.md',
    dir: 'docs/plans/joern-rust-differential-lanes-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '08_confirmation_review.md',
      '00_consolidated_review_report.md'
    ]
  },
  {
    plan: 'docs/plans/joern-rust-behavior-corpus.md',
    dir: 'docs/plans/joern-rust-behavior-corpus-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '08_confirmation_review.md',
      '00_consolidated_review_report.md'
    ]
  },
  {
    plan: 'docs/plans/joern-rust-cli-serialization-api.md',
    dir: 'docs/plans/joern-rust-cli-serialization-api-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '00_consolidated_review_report.md'
    ]
  },
  {
    plan: 'docs/plans/joern-rust-guardrails-integration.md',
    dir: 'docs/plans/joern-rust-guardrails-integration-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '08_confirmation_review.md',
      '00_consolidated_review_report.md'
    ]
  },
  {
    plan: 'docs/plans/joern-rust-lean-chaos.md',
    dir: 'docs/plans/joern-rust-lean-chaos-reviews',
    reports: [
      '01_zoom_out_report.md',
      '01_inventive_catalyst_report.md',
      '02_comprehension_report.md',
      '03a_design_critic.md',
      '03b_structural.md',
      '03c_style.md',
      '05a_implementation_readiness.md',
      '06_revision_review.md',
      '07_pr_readiness_review.md',
      '08_confirmation_review.md',
      '00_consolidated_review_report.md'
    ]
  }
];

const SEVERITIES = new Set(['Blocker', 'Major', 'Nit']);
const DISPOSITIONS = new Set(['fix', 'accept', 'contest', 'defer']);

export function parseConsolidatedTable(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const headerIndex = lines.findIndex((line) => /\|\s*ID\s*\|\s*Severity\s*\|\s*Finding\s*\|\s*Citation\s*\|\s*Disposition\s*\|/.test(line));
  if (headerIndex === -1) return null;
  const rows = [];
  for (const line of lines.slice(headerIndex + 2)) {
    if (!line.startsWith('|')) break;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length !== 5) continue;
    rows.push({ id: cells[0], severity: cells[1], finding: cells[2], citation: cells[3], disposition: cells[4].toLowerCase() });
  }
  return rows;
}

function validateRows(rows, label, violations) {
  if (rows === null) {
    violations.push(`${label} has no findings table`);
    return;
  }
  if (rows.length === 0) {
    violations.push(`${label} table has no rows`);
    return;
  }
  for (const row of rows) {
    if (!SEVERITIES.has(row.severity)) violations.push(`${row.id}: invalid severity ${row.severity}`);
    if (!DISPOSITIONS.has(row.disposition)) violations.push(`${row.id}: invalid disposition ${row.disposition}`);
    if (row.severity === 'Blocker' && row.disposition !== 'fix') violations.push(`${row.id}: Blocker must have disposition fix`);
    if (row.severity === 'Major' && !['fix', 'accept'].includes(row.disposition)) violations.push(`${row.id}: Major must be fix or accept`);
  }
}

function checkPlan(root, spec, violations) {
  if (!fileExists(root, spec.plan)) {
    violations.push(`missing ${spec.plan}`);
    return 0;
  }
  const plan = readText(root, spec.plan);
  for (const heading of REQUIRED_HEADINGS) {
    if (!plan.split(/\r?\n/).some((line) => line.trim() === heading)) violations.push(`plan missing heading ${heading}`);
  }
  for (const report of spec.reports) {
    const path = join(root, spec.dir, report);
    if (!existsSync(path) || readFileSync(path, 'utf8').trim() === '') violations.push(`missing or empty review report ${toPosix(path)}`);
  }
  const consolidatedRel = `${spec.dir}/00_consolidated_review_report.md`;
  if (fileExists(root, consolidatedRel)) {
    const rows = parseConsolidatedTable(readFileSync(join(root, consolidatedRel), 'utf8'));
    validateRows(rows, 'consolidated review report', violations);
  }
  return spec.reports.length;
}

export function checkPlanning(root = ROOT) {
  const violations = [];
  let requiredReports = 0;
  for (const spec of PLANS) requiredReports += checkPlan(root, spec, violations);
  return { violations, requiredReports };
}

cliMain(import.meta.url, () => {
  const result = checkPlanning(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-planning', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`planning: ${result.requiredReports} review reports, headings and dispositions valid\n`);
  return 0;
});
