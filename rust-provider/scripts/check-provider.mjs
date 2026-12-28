import process from 'node:process';
import { cliMain, fileExists, matchesAny, readJson, readText, ROOT, violationsToError, writeJson } from '../../guardrails/scripts/lib.mjs';
import { parseWorkflowJobs, permissionsAreContentsReadOnly, validateWorkflowPins } from '../../guardrails/scripts/check-tooling.mjs';
import { fieldKeysEqual, isPlainObject, isSafeRelativePath } from './provider-lib.mjs';
import { validateLanes } from './provider-lanes.mjs';
import { validateProviderChaosConfig } from './run-provider-chaos.mjs';

const CONFIG_FIELDS = ['checkNamePrefix', 'checks', 'lanes', 'mergeGate', 'provider', 'version', 'workspace'];
const CHECK_FIELDS = ['displayName', 'job', 'name', 'partition', 'workflow'];
const WORKFLOW_PATHS = { neutral: '.github/workflows/rust-provider.yml', deep: '.github/workflows/rust-provider-deep.yml' };
export const REQUIRED_PATH_FILTERS = [
  'rust-provider/**',
  '.github/workflows/rust-provider*.yml',
  'guardrails/**',
  'build.sbt',
  'project/**',
  'testDistro.py',
  'semanticcpg/**',
  'console/**',
  'macros/**',
  'dataflowengineoss/**',
  'joern-cli/**',
  'querydb/**',
  'linter-rules/**',
  'integration-tests/**',
  'docs/guardrails/**',
  'package.json',
  'package-lock.json',
  'slopbuster.config.json',
  'slopbuster.baseline.json'
];
const CLOSURE_PATHS = [
  'joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala',
  'joern-cli/frontends/c2cpg/src/test/scala/io/joern/c2cpg/guardrails/GuardrailBehaviorContractTests.scala',
  'joern-cli/frontends/c2cpg/src/test/scala/io/joern/c2cpg/guardrails/GuardrailHostileSourceFuzzTests.scala',
  'guardrails/fuzz/config.json',
  'guardrails/mutation/config.json',
  'guardrails/lean/JoernGuardrails/Serialization.lean',
  'rust-provider/crates/joern-provider/src/lean.rs',
  'guardrails/scripts/check-lean.mjs',
  'docs/guardrails/README.md',
  'package.json',
  'slopbuster.config.json',
  'semanticcpg/src/test/scala/io/shiftleft/semanticcpg/contract/CpgSchemaContractTests.scala',
  'console/src/test/scala/io/joern/console/FaultInjectionTests.scala',
  'build.sbt',
  'project/Projects.scala',
  'querydb/src/main/scala/io/joern/scanners/c/CopyLoops.scala',
  'integration-tests/src/test/scala/io/joern/integrationtests/ExampleTests.scala'
];
const EXPECTED_EVIDENCE_REQUIRED_TESTS = [
  'direct_json_bytes_match_node_oracle',
  'evidence_manifest_conformance_hashes',
  'exports_deterministic_candidate_bundle',
  'ignores_decoy_oracle_bundle',
  'lean_observations_match_shared_contract',
  'rejects_dirty_or_unsafe_provenance',
  'rejects_missing_extra_partial_artifacts_and_manifest_fields',
  'rejects_unsupported_bundle_definitions_and_contract_versions',
  'renders_behavior_config_transform',
  'renders_behavior_fixture_expansion',
  'renders_behavior_snapshot_expansion',
  'renders_cli_fixture_expansion',
  'renders_fuzz_config_transform',
  'renders_identity_transform',
  'renders_querydb_expected_expansion',
  'renders_querydb_fixture_expansion'
];
const ALLOWED_ACTIONS = new Set([
  'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
  'actions/setup-node@2028fbc5c25fe9cf00d9f06a71cc4710d4507903',
  'actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880',
  'dtolnay/rust-toolchain@d915a31d3cb64096b97269d1c7dd6373c82e7d31',
  'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9'
]);
const JOB_SNIPPETS = [
  {
    workflow: 'neutral',
    job: 'slop-gate',
    runner: 'ubuntu-latest',
    snippets: ['npm ci', 'npm run slop', 'npm run slop:assurance', 'npm run slop:pipeline']
  },
  {
    workflow: 'neutral',
    job: 'guardrails-fast',
    runner: 'ubuntu-latest',
    snippets: [
      'node rust-provider/scripts/check-provider.mjs',
      'node --test "rust-provider/scripts/test/*.test.mjs"',
      'node guardrails/scripts/check-port-oracle.mjs',
      'name: rust-provider-fast-report',
      'path: rust-provider/target/reports/fast/summary.json',
      'if-no-files-found: error',
      'if: always()'
    ]
  },
  {
    workflow: 'neutral',
    job: 'guardrails-evidence',
    runner: 'ubuntu-latest',
    snippets: [
      'timeout-minutes: 120',
      'node rust-provider/scripts/run-provider-evidence.mjs',
      'node rust-provider/scripts/run-provider-chaos.mjs',
      'node guardrails/scripts/run-lean.mjs --scope rust-provider --observe-rust-provider --observations rust-provider/target/reports/lean/observations --report rust-provider/target/reports/lean/summary.json',
      'name: rust-provider-evidence-report',
      'path: rust-provider/target/reports/evidence/summary.json',
      'name: rust-provider-chaos-report',
      'path: rust-provider/target/reports/chaos/summary.json',
      'name: rust-provider-lean-report',
      'path: rust-provider/target/reports/lean/summary.json',
      'if-no-files-found: error',
      'if: always()',
      'toolchain: 1.96.0'
    ]
  },
  {
    workflow: 'neutral',
    job: 'guardrails-mutation',
    runner: 'ubuntu-latest',
    snippets: [
      'node rust-provider/scripts/run-mutation.mjs --smoke',
      'name: rust-provider-mutation-report',
      'path: rust-provider/target/reports/mutation.json',
      'if-no-files-found: error',
      'toolchain: 1.96.0'
    ]
  },
  {
    workflow: 'neutral',
    job: 'rustfmt',
    runner: 'ubuntu-latest',
    snippets: ['cargo fmt --manifest-path rust-provider/Cargo.toml --all --check', 'toolchain: 1.96.0']
  },
  {
    workflow: 'neutral',
    job: 'clippy',
    runner: 'ubuntu-latest',
    snippets: ['cargo clippy --manifest-path rust-provider/Cargo.toml --workspace --all-targets --locked -- -D warnings', 'toolchain: 1.96.0']
  },
  {
    workflow: 'neutral',
    job: 'test-ubuntu',
    runner: 'ubuntu-latest',
    snippets: ['cargo test --manifest-path rust-provider/Cargo.toml --workspace --locked', 'toolchain: 1.96.0']
  },
  {
    workflow: 'deep',
    job: 'model-nightly',
    runner: 'ubuntu-latest',
    snippets: [
      'node rust-provider/scripts/run-model.mjs',
      'name: rust-provider-model-nightly-report',
      'rust-provider/target/reports/model/summary.json',
      'rust-provider/target/reports/model/tlc.log',
      'if-no-files-found: error',
      'toolchain: 1.96.0'
    ]
  },
  {
    workflow: 'deep',
    job: 'mutation-full',
    runner: 'ubuntu-latest',
    snippets: [
      'node rust-provider/scripts/run-mutation.mjs --full',
      'name: rust-provider-mutation-full-report',
      'path: rust-provider/target/reports/mutation.json',
      'if-no-files-found: error',
      'toolchain: 1.96.0'
    ]
  },
  {
    workflow: 'deep',
    job: 'fuzz-nightly-ubuntu',
    runner: 'ubuntu-latest',
    artifact: 'rust-provider-fuzz-nightly-ubuntu-latest'
  },
  {
    workflow: 'deep',
    job: 'fuzz-nightly-windows',
    runner: 'windows-latest',
    artifact: 'rust-provider-fuzz-nightly-windows-latest'
  },
  {
    workflow: 'deep',
    job: 'fuzz-nightly-macos',
    runner: 'macos-latest',
    artifact: 'rust-provider-fuzz-nightly-macos-latest'
  },
  {
    workflow: 'deep',
    job: 'dst-nightly',
    runner: 'ubuntu-latest',
    snippets: [
      'cargo run --manifest-path rust-provider/Cargo.toml --release --locked --bin joern-provider -- dst-nightly --config rust-provider/guardrails/dst/config.json --source-root . --report rust-provider/target/reports/dst/summary.json --mode nightly',
      'name: rust-provider-dst-nightly-report',
      'path: rust-provider/target/reports/dst/summary.json',
      'if-no-files-found: error',
      'toolchain: 1.96.0'
    ]
  }
];
const FUZZ_COMMAND = 'cargo run --manifest-path rust-provider/Cargo.toml --release --locked --bin joern-provider -- fuzz-nightly --config rust-provider/guardrails/fuzz/config.json --corpus rust-provider/guardrails/fuzz/corpus.json --report rust-provider/target/reports/fuzz/summary.json --mode nightly';

function pushUnique(violations, message) {
  if (!violations.includes(message)) violations.push(message);
}

function canonicalPartition(root, violations) {
  let port;
  try {
    port = readJson(root, 'guardrails/contracts/port/config.json');
  } catch {
    pushUnique(violations, 'provider config port contract missing');
    return null;
  }
  const provider = port.rustProvider;
  if (!isPlainObject(provider) || !Array.isArray(provider.neutralChecks) || !Array.isArray(provider.requiredDeepChecks) || !Array.isArray(provider.producerChecks)) {
    pushUnique(violations, 'provider config port partition invalid');
    return null;
  }
  return {
    neutral: [...provider.neutralChecks].sort(),
    deep: [...provider.requiredDeepChecks].sort(),
    producer: [...provider.producerChecks].sort()
  };
}

function partitionFor(partition, name) {
  return Object.keys(partition).find((key) => partition[key].includes(name)) ?? null;
}

function validateConfigShape(root, config, partition, violations) {
  if (!isPlainObject(config) || !fieldKeysEqual(config, CONFIG_FIELDS) || config.version !== 1 || config.provider !== 'rust' || config.workspace !== 'rust-provider' || config.checkNamePrefix !== 'rust-provider: ' || !fieldKeysEqual(config.mergeGate, ['script']) || !isSafeRelativePath(config.mergeGate.script) || !fileExists(root, config.mergeGate.script)) {
    pushUnique(violations, 'provider config invalid');
    return false;
  }
  if (!Array.isArray(config.checks) || config.checks.length !== 13) {
    pushUnique(violations, 'provider config checks invalid');
    return false;
  }
  const seenNames = new Set();
  const seenJobs = new Map();
  for (const check of config.checks) {
    if (!isPlainObject(check) || !fieldKeysEqual(check, CHECK_FIELDS) || typeof check.name !== 'string' || typeof check.job !== 'string' || typeof check.displayName !== 'string' || typeof check.workflow !== 'string' || !Object.values(WORKFLOW_PATHS).includes(check.workflow) || !/^[a-z0-9-]+$/.test(check.job)) {
      pushUnique(violations, `provider config check invalid ${JSON.stringify(check?.name ?? null)}`);
      continue;
    }
    const expectedPartition = partition ? partitionFor(partition, check.name) : null;
    if (!expectedPartition || expectedPartition !== check.partition || check.displayName !== `${config.checkNamePrefix}${check.name}` || seenNames.has(check.name) || !check.workflow.includes(expectedPartition === 'deep' ? 'rust-provider-deep.yml' : 'rust-provider.yml')) {
      pushUnique(violations, `provider config check mapping invalid ${check.name}`);
    }
    seenNames.add(check.name);
    const jobKey = `${check.workflow}#${check.job}`;
    if (seenJobs.has(jobKey)) pushUnique(violations, `provider config duplicate job ${jobKey}`);
    seenJobs.set(jobKey, check.name);
  }
  if (partition && Object.values(partition).flat().some((name) => !seenNames.has(name))) pushUnique(violations, 'provider config check mapping incomplete');
  return true;
}

function workflowViolations(workflowKey, relative, root, violations) {
  if (!fileExists(root, relative)) {
    pushUnique(violations, `provider workflow missing ${relative}`);
    return null;
  }
  const text = readText(root, relative);
  if (/secrets\./.test(text)) pushUnique(violations, `provider workflow ${relative} references secrets`);
  if (!permissionsAreContentsReadOnly(text)) pushUnique(violations, `provider workflow ${relative} must grant only contents: read`);
  validateWorkflowPins(text, relative, violations);
  for (const match of text.matchAll(/uses:\s+([^\s]+)/g)) {
    if (!ALLOWED_ACTIONS.has(match[1])) pushUnique(violations, `provider workflow unexpected action ${match[1]}`);
  }
  if (text.includes('continue-on-error')) pushUnique(violations, `provider workflow ${relative} allows continue-on-error`);
  if (/if:\s*false\b/.test(text)) pushUnique(violations, `provider workflow ${relative} has skipped job condition`);
  for (const match of text.matchAll(/^\s*if:\s*(.+)$/gm)) {
    if (match[1].trim() !== 'always()') pushUnique(violations, `provider workflow ${relative} unexpected condition ${match[1].trim()}`);
  }
  for (const match of text.matchAll(/^\s*- run:\s*(.+)$/gm)) {
    if (/^(echo|true|sleep|exit 0)\b/.test(match[1].trim())) pushUnique(violations, `provider workflow ${relative} has fake command ${match[1].trim()}`);
  }
  if (!/^\s*pull_request:/m.test(text) || !/^\s*workflow_dispatch:/m.test(text)) pushUnique(violations, `provider workflow ${relative} missing triggers`);
  for (const filter of REQUIRED_PATH_FILTERS) {
    if (!text.includes(`      - "${filter}"`)) pushUnique(violations, `provider workflow ${relative} missing path filter ${filter}`);
  }
  const lines = text.split(/\r?\n/);
  const pathsStart = lines.findIndex((line) => /^\s{4}paths:\s*$/.test(line));
  const actualFilters = [];
  if (pathsStart >= 0) {
    for (let index = pathsStart + 1; index < lines.length; index += 1) {
      const line = lines[index];
      if (line.trim() === '') continue;
      const indent = line.length - line.trimStart().length;
      if (indent <= 4) break;
      const match = /^\s{6}- "([^"]+)"\s*$/.exec(line);
      if (match !== null) actualFilters.push(match[1]);
    }
  }
  if (JSON.stringify(actualFilters) !== JSON.stringify(REQUIRED_PATH_FILTERS)) {
    pushUnique(violations, `provider workflow ${relative} path filters mismatch`);
  }
  if (workflowKey === 'neutral') {
    if (!text.includes('group: rust-provider-${{ github.head_ref || github.ref }}') || !text.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}")) pushUnique(violations, `provider workflow ${relative} concurrency invalid`);
  } else {
    if (!/^\s*schedule:/m.test(text) || !text.includes('cron: "17 3 * * *"') || !text.includes('group: rust-provider-deep-${{ github.ref }}') || !text.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}")) pushUnique(violations, `provider workflow ${relative} schedule or concurrency invalid`);
  }
  return { text, parsed: parseWorkflowJobs(text) };
}

function expectedJobSnippets(workflowKey, jobKey) {
  const spec = JOB_SNIPPETS.find((entry) => entry.workflow === workflowKey && entry.job === jobKey);
  if (spec === undefined) return null;
  if (spec.snippets !== undefined) return spec;
  return {
    ...spec,
    snippets: [FUZZ_COMMAND, `name: ${spec.artifact}`, 'path: rust-provider/target/reports/fuzz/summary.json', 'if-no-files-found: error', 'toolchain: 1.96.0']
  };
}

function validateWorkflows(root, config, violations) {
  for (const [workflowKey, relative] of Object.entries(WORKFLOW_PATHS)) {
    const parsedWorkflow = workflowViolations(workflowKey, relative, root, violations);
    if (parsedWorkflow === null) continue;
    const expectedChecks = config.checks.filter((check) => check.workflow === relative);
    const expectedJobs = new Set(expectedChecks.map((check) => check.job));
    for (const job of parsedWorkflow.parsed.jobs) {
      if (!expectedJobs.has(job.key)) pushUnique(violations, `provider workflow ${relative} has unmapped job ${job.key}`);
      const spec = expectedJobSnippets(workflowKey, job.key);
      if (spec === null) continue;
      if (!job.body.includes(`runs-on: ${spec.runner}`)) pushUnique(violations, `provider workflow job ${job.key} runner invalid`);
      for (const snippet of spec.snippets) {
        if (!job.body.includes(snippet)) pushUnique(violations, `provider workflow job ${job.key} missing snippet ${snippet}`);
      }
    }
    for (const check of expectedChecks) {
      const job = parsedWorkflow.parsed.jobs.find((entry) => entry.key === check.job);
      if (job === undefined) {
        pushUnique(violations, `provider workflow ${relative} missing job ${check.job}`);
        continue;
      }
      if (job.display !== check.displayName) pushUnique(violations, `provider workflow job ${check.job} display name mismatch`);
      if (expectedJobSnippets(workflowKey, check.job) === null) pushUnique(violations, `provider workflow job ${check.job} lacks validation contract`);
    }
    if (workflowKey === 'neutral') {
      const evidenceJob = parsedWorkflow.parsed.jobs.find((entry) => entry.key === 'guardrails-evidence');
      if (evidenceJob !== undefined) {
        const body = evidenceJob.body;
        const orderedSteps = [
          'node rust-provider/scripts/run-provider-evidence.mjs',
          'node rust-provider/scripts/run-provider-chaos.mjs',
          'node guardrails/scripts/run-lean.mjs --scope rust-provider --observe-rust-provider --observations rust-provider/target/reports/lean/observations --report rust-provider/target/reports/lean/summary.json'
        ];
        let previous = -1;
        for (const step of orderedSteps) {
          const position = body.indexOf(step);
          if (position <= previous) pushUnique(violations, `provider workflow evidence step order invalid ${step}`);
          previous = position;
        }
        for (const step of orderedSteps.slice(1)) {
          const marker = `run: ${step}`;
          const index = body.indexOf(marker);
          if (index >= 0 && !body.slice(0, index).endsWith('if: always()\n        ')) {
            pushUnique(violations, `provider workflow evidence step missing always condition: ${marker}`);
          }
        }
        if (body.includes('if: always()\n        run: node rust-provider/scripts/run-provider-evidence.mjs')) {
          pushUnique(violations, 'provider workflow evidence run-evidence must not be conditional');
        }
        const lines = body.split('\n');
        for (let index = 0; index < lines.length; index += 1) {
          if (!lines[index].includes('uses: actions/upload-artifact@')) continue;
          if (index === 0 || lines[index - 1].trim() !== '- if: always()') {
            pushUnique(violations, `provider workflow evidence upload missing always condition at step ${index}`);
          }
          const uploadBlock = lines.slice(index, Math.min(lines.length, index + 10)).join('\n');
          if (!uploadBlock.includes('if-no-files-found: error')) {
            pushUnique(violations, `provider workflow evidence upload may be skipped at step ${index}`);
          }
        }
        if (!/timeout-minutes:\s*120\b/.test(body)) pushUnique(violations, 'provider workflow evidence timeout must be 120');
      }
    }
  }
}

function validateEvidenceRequiredTests(root, violations) {
  const relative = 'rust-provider/guardrails/evidence-lane.json';
  if (!fileExists(root, relative)) return;
  let evidence;
  try {
    evidence = readJson(root, relative);
  } catch {
    pushUnique(violations, 'provider evidence config invalid');
    return;
  }
  const contractSuite = evidence.suites?.find((suite) => suite.id === 'provider-contract');
  const tests = contractSuite?.requiredTests;
  if (!Array.isArray(tests)) {
    pushUnique(violations, 'provider evidence required test count invalid');
    return;
  }
  if (tests.length !== 16) {
    pushUnique(violations, 'provider evidence required test count invalid');
  }
  if (JSON.stringify(tests) !== JSON.stringify([...tests].sort())) {
    pushUnique(violations, 'provider evidence required tests must be sorted');
  }
  if (!tests.includes('lean_observations_match_shared_contract')) {
    pushUnique(violations, 'provider evidence required test missing lean_observations_match_shared_contract');
  }
  if (JSON.stringify(tests) !== JSON.stringify(EXPECTED_EVIDENCE_REQUIRED_TESTS)) {
    pushUnique(violations, 'provider evidence required tests mismatch');
  }
  for (const expectedTest of EXPECTED_EVIDENCE_REQUIRED_TESTS) {
    if (!tests.includes(expectedTest)) pushUnique(violations, `provider evidence required test missing ${expectedTest}`);
  }
  for (const actualTest of tests) {
    if (!EXPECTED_EVIDENCE_REQUIRED_TESTS.includes(actualTest)) pushUnique(violations, `provider evidence required test unexpected ${actualTest}`);
  }
  if (tests.indexOf('lean_observations_match_shared_contract') !== 4) {
    pushUnique(violations, 'provider evidence required test lean_observations_match_shared_contract position invalid');
  }
}

function validateChaosConfig(root, violations) {
  const relative = 'rust-provider/guardrails/chaos/scenarios.json';
  if (!fileExists(root, relative)) {
    pushUnique(violations, 'provider chaos config missing');
    return;
  }
  let config;
  try {
    config = readJson(root, relative);
  } catch {
    pushUnique(violations, 'provider chaos config invalid');
    return;
  }
  for (const violation of validateProviderChaosConfig(config)) pushUnique(violations, violation);
  const testsPath = 'rust-provider/crates/joern-provider/tests/chaos.rs';
  if (!fileExists(root, testsPath)) {
    pushUnique(violations, 'provider chaos tests missing');
    return;
  }
  const source = readText(root, testsPath);
  for (const scenario of Array.isArray(config.scenarios) ? config.scenarios : []) {
    const testName = scenario?.providers?.rust?.testName;
    if (typeof testName === 'string' && !new RegExp(`fn\\s+${testName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`).test(source)) {
      pushUnique(violations, `provider chaos test missing ${testName}`);
    }
  }
  const runnerPath = 'rust-provider/scripts/run-provider-chaos.mjs';
  if (fileExists(root, runnerPath)) {
    const runner = readText(root, runnerPath);
    for (const snippet of ['runProviderChaos', 'rust-provider/target/reports/chaos/summary.json', '--test-threads=1', '600000', '480000']) {
      if (!runner.includes(snippet)) pushUnique(violations, `provider chaos runner missing snippet ${snippet}`);
    }
  }
  for (const relativePath of CLOSURE_PATHS) {
    if (!matchesAny(relativePath, REQUIRED_PATH_FILTERS)) pushUnique(violations, `provider path filter closure missing ${relativePath}`);
  }
}

function validateScripts(root, config, violations) {
  for (const relative of ['rust-provider/scripts/check-provider.mjs', 'rust-provider/scripts/provider-lib.mjs', 'rust-provider/scripts/provider-lanes.mjs', 'rust-provider/scripts/run-provider-evidence.mjs', 'rust-provider/scripts/run-provider-chaos.mjs', 'rust-provider/scripts/run-mutation.mjs', 'rust-provider/scripts/run-model.mjs', 'rust-provider/scripts/merge-gate.mjs']) {
    if (!fileExists(root, relative)) pushUnique(violations, `provider script missing ${relative}`);
  }
  validateEvidenceRequiredTests(root, violations);
  validateChaosConfig(root, violations);
  const evidenceScript = fileExists(root, 'rust-provider/scripts/run-provider-evidence.mjs') ? readText(root, 'rust-provider/scripts/run-provider-evidence.mjs') : '';
  const comparator = config.lanes?.parity?.comparator;
  if (comparator !== 'guardrails/scripts/check-port-parity.mjs' || config.lanes?.parity?.oracleContract !== 'guardrails/contracts/port/config.json' || !evidenceScript.includes("'parity'") || !evidenceScript.includes("'comparator'") || !evidenceScript.includes('--candidate') || !evidenceScript.includes('--candidate-repo')) {
    pushUnique(violations, 'provider evidence parity wiring invalid');
  }
  const mutationScript = fileExists(root, 'rust-provider/scripts/run-mutation.mjs') ? readText(root, 'rust-provider/scripts/run-mutation.mjs') : '';
  if (!mutationScript.includes('runMutationSuiteFromManifest')) pushUnique(violations, 'provider mutation runner invalid');
  const modelScript = fileExists(root, 'rust-provider/scripts/run-model.mjs') ? readText(root, 'rust-provider/scripts/run-model.mjs') : '';
  if (!modelScript.includes('fetchPinned')) pushUnique(violations, 'provider model runner invalid');
  if (!fileExists(root, 'rust-provider/scripts/test/provider.test.mjs')) pushUnique(violations, 'provider tests missing');
  else if ((readText(root, 'rust-provider/scripts/test/provider.test.mjs').match(/^\s*test\s*\(/gm) ?? []).length < 5) pushUnique(violations, 'provider tests count invalid');
}

export function checkProvider(root = ROOT) {
  const violations = [];
  let config = null;
  try {
    config = readJson(root, 'rust-provider/guardrails/provider.json');
  } catch {
    pushUnique(violations, 'provider config invalid');
  }
  const partition = canonicalPartition(root, violations);
  if (config !== null && validateConfigShape(root, config, partition, violations)) {
    validateLanes(root, config, violations);
    validateWorkflows(root, config, violations);
    validateScripts(root, config, violations);
  }
  const sortedViolations = [...new Set(violations)].sort();
  const summary = {
    version: 1,
    lane: 'provider-fast',
    status: sortedViolations.length === 0 ? 'passed' : 'failed',
    checks: 13,
    lanes: 6,
    violations: sortedViolations
  };
  return { violations: sortedViolations, summary };
}

cliMain(import.meta.url, () => {
  const result = checkProvider(ROOT);
  let reportPath = 'rust-provider/target/reports/fast/summary.json';
  try {
    const config = readJson(ROOT, 'rust-provider/guardrails/provider.json');
    reportPath = config?.lanes?.evidence?.fastReport ?? reportPath;
  } catch {
    reportPath = 'rust-provider/target/reports/fast/summary.json';
  }
  writeJson(ROOT, reportPath, result.summary);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-provider', result.violations).message}\n`);
    return 1;
  }
  process.stdout.write('rust provider: 13 checks and 6 lanes valid\n');
  return 0;
});
