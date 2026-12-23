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

const REQUIRED_REPORTS = [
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

export function checkPlanning(root = ROOT) {
  const violations = [];
  const planRel = 'docs/plans/joern-guardrails.md';
  if (!fileExists(root, planRel)) return { violations: [`missing ${planRel}`], requiredReports: REQUIRED_REPORTS };
  const plan = readText(root, planRel);
  for (const heading of REQUIRED_HEADINGS) {
    if (!plan.split(/\r?\n/).some((line) => line.trim() === heading)) violations.push(`plan missing heading ${heading}`);
  }
  for (const report of REQUIRED_REPORTS) {
    const path = join(root, 'docs', 'plans', 'joern-guardrails-reviews', report);
    if (!existsSync(path) || readFileSync(path, 'utf8').trim() === '') violations.push(`missing or empty review report ${toPosix(path)}`);
  }
  const consolidatedRel = 'docs/plans/joern-guardrails-reviews/00_consolidated_review_report.md';
  if (fileExists(root, consolidatedRel)) {
    const rows = parseConsolidatedTable(readFileSync(join(root, consolidatedRel), 'utf8'));
    if (rows === null) violations.push('consolidated review report has no findings table');
    else if (rows.length === 0) violations.push('consolidated review report table has no rows');
    else {
      for (const row of rows) {
        if (!SEVERITIES.has(row.severity)) violations.push(`${row.id}: invalid severity ${row.severity}`);
        if (!DISPOSITIONS.has(row.disposition)) violations.push(`${row.id}: invalid disposition ${row.disposition}`);
        if (row.severity === 'Blocker' && row.disposition !== 'fix') violations.push(`${row.id}: Blocker must have disposition fix`);
        if (row.severity === 'Major' && !['fix', 'accept'].includes(row.disposition)) violations.push(`${row.id}: Major must be fix or accept`);
      }
    }
  }
  return { violations, requiredReports: REQUIRED_REPORTS };
}

cliMain(import.meta.url, () => {
  const result = checkPlanning(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-planning', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write(`planning: ${result.requiredReports.length} review reports, headings and dispositions valid\n`);
  return 0;
});
