import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib.mjs';
import { checkPlanning, parseConsolidatedTable } from '../check-planning.mjs';
import { copyRel, withTemp } from './helpers.mjs';

const consolidated = 'docs/plans/joern-guardrails-reviews/00_consolidated_review_report.md';
const plan = 'docs/plans/joern-guardrails.md';

test('checkPlanning passes on the repository plan and reviews', () => {
  assert.deepEqual(checkPlanning(ROOT).violations, []);
});

test('parseConsolidatedTable reads severity and disposition rows', () => {
  const rows = parseConsolidatedTable(readFileSync(join(ROOT, consolidated), 'utf8'));
  assert.equal(Array.isArray(rows), true);
  assert.equal(rows.length > 0, true);
  for (const row of rows) {
    assert.equal(typeof row.id, 'string');
    assert.equal(typeof row.finding, 'string');
    assert.equal(typeof row.citation, 'string');
  }
});

test('checkPlanning fails when a required heading is removed', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    const path = join(directory, plan);
    const text = readFileSync(path, 'utf8').replace('## Non-functional requirements', '## Removed heading');
    writeFileSync(path, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.includes('plan missing heading ## Non-functional requirements'), true);
  });
});

test('checkPlanning rejects an open Blocker and an invalid disposition', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    const path = join(directory, consolidated);
    const text = readFileSync(path, 'utf8').replace(/\| Blocker \|([^|]*)\|[^|]*\| fix \|/, '| Blocker |$1|x| accept |');
    writeFileSync(path, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('Blocker must have disposition fix')), true);
  });
});

test('checkPlanning fails for a missing plan', () => {
  withTemp((directory) => {
    const result = checkPlanning(directory);
    assert.equal(result.violations.includes('missing docs/plans/joern-guardrails.md'), true);
    assert.equal(result.violations.includes('missing docs/plans/joern-deep-pr-checks.md'), true);
  });
});

test('checkPlanning validates the deep plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    const missingReport = join(directory, 'docs/plans/joern-deep-pr-checks-reviews/06c_final_review.md');
    rmSync(missingReport);
    const planPath = join(directory, 'docs/plans/joern-deep-pr-checks.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06c_final_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
  });
});

test('checkPlanning rejects a deleted 07 PR-readiness report', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-deep-pr-checks-reviews/07_pr_readiness_review.md'));
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
  });
});

test('checkPlanning validates the coverage plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-coverage-95-reviews/06_revision_review.md'));
    const planPath = join(directory, 'docs/plans/joern-coverage-95.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06_revision_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
  });
});

test('checkPlanning validates the rust port plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-rust-port-contracts-reviews/06_revision_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-port-contracts-reviews/07_pr_readiness_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-port-contracts-reviews/08_confirmation_review.md'));
    const planPath = join(directory, 'docs/plans/joern-rust-port-contracts.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06_revision_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('08_confirmation_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
  });
});

test('checkPlanning validates the rust provider plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-rust-provider-reviews/06_revision_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-provider-reviews/07_pr_readiness_review.md'));
    const planPath = join(directory, 'docs/plans/joern-rust-provider.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06_revision_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
  });
});

test('checkPlanning validates the querydb oracle plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-rust-querydb-oracle-reviews/06_revision_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-querydb-oracle-reviews/07_pr_readiness_review.md'));
    const planPath = join(directory, 'docs/plans/joern-rust-querydb-oracle.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06_revision_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
  });
});

test('checkPlanning validates the live differential plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-rust-live-differential-reviews/06_revision_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-live-differential-reviews/07_pr_readiness_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-live-differential-reviews/08_confirmation_review.md'));
    const planPath = join(directory, 'docs/plans/joern-rust-live-differential.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06_revision_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('08_confirmation_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
  });
});

test('checkPlanning validates the differential plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-rust-differential-lanes-reviews/06_revision_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-differential-lanes-reviews/07_pr_readiness_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-differential-lanes-reviews/08_confirmation_review.md'));
    const planPath = join(directory, 'docs/plans/joern-rust-differential-lanes.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06_revision_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('08_confirmation_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
  });
});

test('checkPlanning validates the behavior corpus plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-rust-behavior-corpus-reviews/06_revision_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-behavior-corpus-reviews/07_pr_readiness_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-behavior-corpus-reviews/08_confirmation_review.md'));
    const planPath = join(directory, 'docs/plans/joern-rust-behavior-corpus.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06_revision_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('08_confirmation_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
  });
});

test('checkPlanning validates the cli serialization plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-rust-cli-serialization-api-reviews/07_pr_readiness_review.md'));
    const planPath = join(directory, 'docs/plans/joern-rust-cli-serialization-api.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
  });
});

test('checkPlanning validates the guardrails integration plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-rust-guardrails-integration-reviews/06_revision_review.md'), { force: true });
    rmSync(join(directory, 'docs/plans/joern-rust-guardrails-integration-reviews/07_pr_readiness_review.md'), { force: true });
    rmSync(join(directory, 'docs/plans/joern-rust-guardrails-integration-reviews/08_confirmation_review.md'), { force: true });
    const planPath = join(directory, 'docs/plans/joern-rust-guardrails-integration.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06_revision_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('08_confirmation_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
    assert.equal(result.requiredReports, 131);
    assert.equal(checkPlanning(ROOT).requiredReports, 131);
  });
});

test('checkPlanning validates the lean chaos plan and rejects missing reports or headings', () => {
  withTemp((directory) => {
    copyRel(directory, ['docs/plans']);
    rmSync(join(directory, 'docs/plans/joern-rust-lean-chaos-reviews/06_revision_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-lean-chaos-reviews/07_pr_readiness_review.md'));
    rmSync(join(directory, 'docs/plans/joern-rust-lean-chaos-reviews/08_confirmation_review.md'));
    const planPath = join(directory, 'docs/plans/joern-rust-lean-chaos.md');
    const text = readFileSync(planPath, 'utf8').replace('## Verification Plan', '## Removed verification');
    writeFileSync(planPath, text, 'utf8');
    const result = checkPlanning(directory);
    assert.equal(result.violations.some((item) => item.includes('06_revision_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('07_pr_readiness_review.md')), true);
    assert.equal(result.violations.some((item) => item.includes('08_confirmation_review.md')), true);
    assert.equal(result.violations.includes('plan missing heading ## Verification Plan'), true);
    assert.equal(result.requiredReports, 131);
    assert.equal(checkPlanning(ROOT).requiredReports, 131);
  });
});
