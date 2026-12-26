import { isDeepStrictEqual } from 'node:util';
import { fileExists, readJson, readText, ROOT } from './lib.mjs';

const EXPECTED_CLI_COMMANDS = [{"id":"joern-export-error-missing-cpg","binary":"joern-export","kind":"error","args":["missing.bin","--out","$TMP/out"],"exitCode":1,"stderrContains":["CPG at missing.bin does not exist."]},{"id":"joern-export-error-unsupported-combination","binary":"joern-export","kind":"error","args":["--repr","ddg","--format","graphson"],"exitCode":1,"stderrContains":["repr=ddg is not supported for format=graphson (supported: all, cpg)"]},{"id":"joern-export-help","binary":"joern-export","kind":"help","args":["--help"],"exitCode":0,"stdoutContains":["Dump intermediate graph representations","Formats other than dot","joern-export","representation to extract"],"stdoutFirstToken":"joern"},{"id":"joern-export-version","binary":"joern-export","kind":"version","args":["--version"],"exitCode":0,"stdoutContains":["joern "],"stdoutFirstToken":"joern"},{"id":"joern-flow-error-missing-cpg","binary":"joern-flow","kind":"error","args":["source","sink","missing.bin"],"exitCode":1,"stderrContains":["CPG at missing.bin does not exist."]},{"id":"joern-flow-help","binary":"joern-flow","kind":"help","args":["--help"],"exitCode":0,"stdoutContains":["--dst-param","--src-param","Find flows","joern-flow"],"stdoutFirstToken":"joern"},{"id":"joern-flow-version","binary":"joern-flow","kind":"version","args":["--version"],"exitCode":0,"stdoutContains":["joern "],"stdoutFirstToken":"joern"},{"id":"joern-help","binary":"joern","kind":"help","args":["--help"],"exitCode":0,"stdoutContains":["Misc","Plugin Management","REST server mode","Script execution"],"stdoutFirstToken":"joern"},{"id":"joern-parse-error-missing-input","binary":"joern-parse","kind":"error","args":[],"exitCode":1,"stdoutContains":["Usage: joern-parse"],"stderrContains":["Input path required"]},{"id":"joern-parse-error-unknown-option","binary":"joern-parse","kind":"error","args":["--unknown-option"],"exitCode":1,"stderrContains":["--unknown-option"]},{"id":"joern-parse-help","binary":"joern-parse","kind":"help","args":["--help"],"exitCode":0,"stdoutContains":["--frontend-args","Misc","Overlay application stage","joern-parse"],"stdoutFirstToken":"joern"},{"id":"joern-parse-list-languages","binary":"joern-parse","kind":"list","args":["--list-languages"],"exitCode":0,"stdoutContains":["- c","Available languages (case insensitive):"]},{"id":"joern-parse-version","binary":"joern-parse","kind":"version","args":["--version"],"exitCode":0,"stdoutContains":["joern "],"stdoutFirstToken":"joern"},{"id":"joern-scan-error-no-source","binary":"joern-scan","kind":"error","args":["--tags","all"],"exitCode":1,"stdoutContains":["Usage: joern-scan"]},{"id":"joern-scan-error-unknown-option","binary":"joern-scan","kind":"error","args":["--unknown-option"],"exitCode":1,"stderrContains":["--unknown-option"]},{"id":"joern-scan-help","binary":"joern-scan","kind":"help","args":["--help"],"exitCode":0,"stdoutContains":["Creates a code property graph and scans it with queries from installed bundles.","joern-scan"],"stdoutFirstToken":"joern"},{"id":"joern-scan-list-languages","binary":"joern-scan","kind":"list","args":["--list-languages"],"exitCode":0,"stdoutContains":["- c","Available languages (case insensitive):"]},{"id":"joern-slice-error-missing-input","binary":"joern-slice","kind":"error","args":["data-flow","missing.bin"],"exitCode":1,"stderrContains":["not found or not regular"]},{"id":"joern-slice-error-no-command","binary":"joern-slice","kind":"error","args":[],"exitCode":1,"stderrContains":["No command specified!"]},{"id":"joern-slice-help","binary":"joern-slice","kind":"help","args":["--help"],"exitCode":0,"stdoutContains":["Extract various slices from the CPG.","data-flow","joern-slice","usages"],"stdoutFirstToken":"joern"},{"id":"joern-slice-version","binary":"joern-slice","kind":"version","args":["--version"],"exitCode":0,"stdoutContains":["joern "],"stdoutFirstToken":"joern"},{"id":"joern-vectors-error-missing-cpg","binary":"joern-vectors","kind":"error","args":["missing.bin"],"exitCode":1,"stderrContains":["CPG at missing.bin does not exist."]},{"id":"joern-vectors-help","binary":"joern-vectors","kind":"help","args":["--help"],"exitCode":0,"stdoutContains":["Extract vector representations of code from CPG","joern-vectors"],"stdoutFirstToken":"joern"},{"id":"joern-vectors-version","binary":"joern-vectors","kind":"version","args":["--version"],"exitCode":0,"stdoutContains":["joern "],"stdoutFirstToken":"joern"},{"id":"joern-version","binary":"joern","kind":"version","args":["--version"],"exitCode":0,"stdoutContains":["joern "],"stdoutFirstToken":"joern"}];
const EXPECTED_CLI_WORKFLOWS = [{"id":"flow-slice-workflow","fixture":"flow","files":[],"steps":[{"id":"parse-flow","binary":"joern-parse","kind":"parse","args":["$FIXTURE","-o","$CPG"],"exitCode":0,"stdoutContains":["Parsing code at:","Successfully wrote graph to:"],"outputs":[{"kind":"file","path":"$CPG"}]},{"id":"flow-file","binary":"joern-flow","kind":"flow","args":["source","sink","$CPG","-o","$TMP/flows.txt"],"exitCode":0,"outputs":[{"kind":"file","path":"$TMP/flows.txt","contains":["input"]}]},{"id":"flow-repeat-output-error","binary":"joern-flow","kind":"error","args":["source","sink","$CPG","-o","$TMP/flows.txt"],"exitCode":1,"stderrContains":["already exists"]},{"id":"flow-stdout","binary":"joern-flow","kind":"flow","args":["source","sink","$CPG"],"exitCode":0,"stdoutContains":["input","sink"]},{"id":"slice-dataflow","binary":"joern-slice","kind":"slice","args":["data-flow","$CPG","--sink-filter",".*sink.*","-o","$TMP/slice"],"exitCode":0,"stdoutContains":["Slices have been successfully generated and written to"],"outputs":[{"kind":"file","path":"$TMP/slice.json","jsonKeys":["$type","edges","nodes"]}]},{"id":"slice-usages","binary":"joern-slice","kind":"slice","args":["usages","$CPG","-o","$TMP/usages"],"exitCode":0,"stdoutContains":["Slices have been successfully generated and written to"],"outputs":[{"kind":"file","path":"$TMP/usages.json","jsonKeys":["$type","objectSlices","userDefinedTypes"]}]},{"id":"vectors-json","binary":"joern-vectors","kind":"vectors","args":["$CPG","-o","$TMP/vectors.json"],"exitCode":0,"outputs":[{"kind":"file","path":"$TMP/vectors.json","jsonKeys":["edges","objects","vectors"],"arrayNonEmpty":["edges","objects","vectors"]}]}]},{"id":"parse-export-workflow","fixture":"flow","files":[],"steps":[{"id":"parse-flow","binary":"joern-parse","kind":"parse","args":["$FIXTURE","-o","$CPG"],"exitCode":0,"stdoutContains":["Parsing code at:","Successfully wrote graph to:"],"outputs":[{"kind":"file","path":"$CPG"}]},{"id":"export-dot-ast","binary":"joern-export","kind":"export","args":["$CPG","-o","$TMP/export-ast","--repr","ast","--format","dot"],"exitCode":0,"outputs":[{"kind":"directory","path":"$TMP/export-ast","glob":"*.dot","minFiles":1,"contains":["digraph"]}]},{"id":"export-dot-ddg","binary":"joern-export","kind":"export","args":["$CPG","-o","$TMP/export-ddg","--repr","ddg","--format","dot"],"exitCode":0,"outputs":[{"kind":"directory","path":"$TMP/export-ddg","glob":"*.dot","minFiles":1,"contains":["digraph"]}]},{"id":"export-dot-pdg","binary":"joern-export","kind":"export","args":["$CPG","-o","$TMP/export-pdg","--repr","pdg","--format","dot"],"exitCode":0,"outputs":[{"kind":"directory","path":"$TMP/export-pdg","glob":"*.dot","minFiles":1,"contains":["digraph"]}]},{"id":"export-graphml","binary":"joern-export","kind":"export","args":["$CPG","-o","$TMP/export-graphml","--repr","all","--format","graphml"],"exitCode":0,"outputs":[{"kind":"file","path":"$TMP/export-graphml/export.xml","contains":["<graphml"]}]},{"id":"export-graphson","binary":"joern-export","kind":"export","args":["$CPG","-o","$TMP/export-graphson","--repr","all","--format","graphson"],"exitCode":0,"stdoutContains":["exported"],"outputs":[{"kind":"file","path":"$TMP/export-graphson/export.json","contains":["g:Edge","g:Vertex"]}]},{"id":"export-neo4jcsv","binary":"joern-export","kind":"export","args":["$CPG","-o","$TMP/export-neo4jcsv","--repr","all","--format","neo4jcsv"],"exitCode":0,"stdoutContains":["exported"],"outputs":[{"kind":"directory","path":"$TMP/export-neo4jcsv","glob":"*_data.csv","minFiles":1},{"kind":"directory","path":"$TMP/export-neo4jcsv","glob":"*_header.csv","minFiles":1,"contains":[":ID",":LABEL"]}]}]},{"id":"script-query-workflow","fixture":"flow","files":[{"path":"$TMP/hello.sc","content":"@main def main(name: String) = println(\"hello \" + name)\n"},{"path":"$TMP/query.sc","content":"@main def main() = {\n  importCpg(\"cpg.bin\")\n  println(cpg.method.name.l.sorted.mkString(\",\"))\n}\n"}],"steps":[{"id":"parse-flow","binary":"joern-parse","kind":"parse","args":["$FIXTURE","-o","$CPG"],"exitCode":0,"stdoutContains":["Parsing code at:","Successfully wrote graph to:"],"outputs":[{"kind":"file","path":"$CPG"}]},{"id":"script-param","binary":"joern","kind":"script","args":["--script","$TMP/hello.sc","--param","name=world"],"exitCode":0,"stdoutContains":["hello world"]},{"id":"script-query","binary":"joern","kind":"script","args":["--script","$TMP/query.sc"],"exitCode":0,"stdoutContains":["sink","source"]},{"id":"script-missing","binary":"joern","kind":"error","args":["--script","$TMP/missing.sc"],"exitCode":1,"stdoutContains":["does not exist","given script file"]}]}];
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSortedStrings(value) {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item !== '') && value.every((item, index) => index === 0 || value[index - 1] < item);
}

function fieldKeysEqual(value, expected) {
  return isPlainObject(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expected].sort());
}

const CLI_OWNERSHIP = {
  joern: {
    sources: [
      ['joern-cli/src/main/scala/io/joern/joerncli/console/ReplBridge.scala', ['applicationName = "joern"']],
      ['console/src/main/scala/io/joern/console/BridgeBase.scala', ['Script execution', 'Plugin Management', 'REST server mode']],
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/JoernVersion.scala', ['version(OptionName)']]
    ],
    tests: [['guardrails/scripts/test/cli-contract.test.mjs', ['command probe', 'workflow']]]
  },
  'joern-parse': {
    sources: [
      ['joern-cli/src/main/scala/io/joern/joerncli/JoernParse.scala', ['list-languages', 'Overlay application stage', 'Input path required']],
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/JoernVersion.scala', ['version(OptionName)']],
      ['joern-cli/src/main/scala/io/joern/joerncli/CpgBasedTool.scala', ['frontend-args']]
    ],
    tests: [
      ['joern-cli/src/test/scala/io/joern/joerncli/JoernParseTests.scala', ['joern-parse --overlaysonly']],
      ['guardrails/scripts/test/cli-contract.test.mjs', ['command probe']]
    ]
  },
  'joern-export': {
    sources: [
      ['joern-cli/src/main/scala/io/joern/joerncli/JoernExport.scala', ['unsupportedCombination', 'exitIfInvalid', 'Dump intermediate graph representations', 'Formats other than dot']],
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/JoernVersion.scala', ['version(OptionName)']]
    ],
    tests: [
      ['joern-cli/src/test/scala/io/joern/joerncli/JoernExportTests.scala', ['serialization roundtrip digest', 'dot representations']],
      ['guardrails/scripts/test/cli-contract.test.mjs', ['workflow']]
    ]
  },
  'joern-flow': {
    sources: [
      ['joern-cli/src/main/scala/io/joern/joerncli/JoernFlow.scala', ['Find flows', 'src-param', 'dst-param', 'exitWithError']],
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/JoernVersion.scala', ['version(OptionName)']]
    ],
    tests: [
      ['joern-cli/src/test/scala/io/joern/joerncli/JoernFlowTests.scala', ['refuse to overwrite an existing output file']],
      ['guardrails/scripts/test/cli-contract.test.mjs', ['workflow']]
    ]
  },
  'joern-slice': {
    sources: [
      ['joern-cli/src/main/scala/io/joern/joerncli/JoernSlice.scala', ['data-flow', 'usages', 'No command specified!', 'file-filter', 'sink-filter', 'saveSlice']],
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/JoernVersion.scala', ['version(OptionName)']]
    ],
    tests: [['guardrails/scripts/test/cli-contract.test.mjs', ['workflow']]]
  },
  'joern-vectors': {
    sources: [
      ['joern-cli/src/main/scala/io/joern/joerncli/JoernVectors.scala', ['Extract vector representations of code from CPG', 'dimToFeature', 'writeVectors']],
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/JoernVersion.scala', ['version(OptionName)']]
    ],
    tests: [
      ['joern-cli/src/test/scala/io/joern/joerncli/JoernVectorsTests.scala', ['write valid JSON to the file']],
      ['guardrails/scripts/test/cli-contract.test.mjs', ['workflow']]
    ]
  },
  'joern-scan': {
    sources: [
      ['joern-cli/src/main/scala/io/joern/joerncli/JoernScan.scala', ['Creates a code property graph and scans it with queries from installed bundles.', 'list-languages', 'tags']],
      ['joern-cli/frontends/x2cpg/src/main/scala/io/joern/x2cpg/utils/JoernVersion.scala', ['version(OptionName)']]
    ],
    tests: [['guardrails/scripts/test/cli-contract.test.mjs', ['command probe']]]
  }
};

const CLI_TOP_LEVEL_KEYS = ['version', 'entries', 'fixtures', 'commands', 'workflows'];
const CLI_ALLOWED_PLACEHOLDERS = new Set(['$TMP', '$CPG', '$FIXTURE']);
const CLI_COMMAND_OPTIONAL_KEYS = ['stdoutContains', 'stdoutNotContains', 'stderrContains', 'stderrNotContains', 'stdoutFirstToken'];
const CLI_OUTPUT_KEYS = ['path', 'kind', 'glob', 'minFiles', 'contains', 'jsonKeys', 'arrayNonEmpty'];

function cliPlaceholders(value) {
  return value.match(/\$[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
}

function validateCliPlaceholders(value, label, violations) {
  for (const token of cliPlaceholders(value)) {
    if (!CLI_ALLOWED_PLACEHOLDERS.has(token)) violations.push(`${label} unknown placeholder ${token}`);
  }
}

function validateCliOwnership(root, binary, violations, checked = null) {
  if (checked !== null && checked.has(binary)) return checked.get(binary);
  const owner = CLI_OWNERSHIP[binary];
  if (owner === undefined) {
    violations.push(`cli.json binary ${binary} missing owner map`);
    if (checked !== null) checked.set(binary, '');
    return '';
  }
  let sourceText = '';
  for (const [rel, markers] of owner.sources) {
    if (!fileExists(root, rel)) {
      violations.push(`cli.json missing owner file ${rel}`);
      continue;
    }
    const text = readText(root, rel);
    sourceText += `${text}\n`;
    for (const marker of markers) {
      if (!text.includes(marker)) violations.push(`cli.json missing owner marker ${rel} ${marker}`);
    }
  }
  for (const [rel, markers] of owner.tests) {
    if (!fileExists(root, rel)) {
      violations.push(`cli.json missing test file ${rel}`);
      continue;
    }
    const text = readText(root, rel);
    for (const marker of markers) {
      if (!text.includes(marker)) violations.push(`cli.json missing test marker ${rel} ${marker}`);
    }
  }
  if (checked !== null) checked.set(binary, sourceText);
  return sourceText;
}

function validateCliFlagTokens(args, sourceText, binary, label, violations) {
  if (CLI_OWNERSHIP[binary] === undefined) return;
  for (const arg of args) {
    if (!arg.startsWith('--') || arg === '--unknown-option') continue;
    const token = arg.slice(2);
    if (token === '' || !sourceText.includes(token)) {
      violations.push(`${label} flag ${arg} missing from owner source`);
    }
  }
}

function validateCliStringArrays(item, label, keys, violations) {
  for (const key of keys) {
    if (Object.hasOwn(item, key) && !isSortedStrings(item[key])) {
      violations.push(`${label} ${key} must be sorted unique non-empty string array`);
    }
  }
}

function validateCliOutputs(outputs, label, violations) {
  if (!Array.isArray(outputs) || outputs.length === 0) {
    violations.push(`${label} outputs must be non-empty array`);
    return;
  }
  let previous = null;
  for (const output of outputs) {
    if (!isPlainObject(output) || !Object.hasOwn(output, 'path') || !Object.hasOwn(output, 'kind')) {
      violations.push(`${label} output invalid`);
      continue;
    }
    const unknownKeys = Object.keys(output).filter((key) => !CLI_OUTPUT_KEYS.includes(key));
    if (unknownKeys.length > 0) violations.push(`${label} output invalid`);
    if (typeof output.path !== 'string' || output.path === '') violations.push(`${label} output path invalid`);
    else validateCliPlaceholders(output.path, `${label} output`, violations);
    if (output.kind !== 'file' && output.kind !== 'directory') violations.push(`${label} output kind invalid`);
    if (Object.hasOwn(output, 'glob') && (typeof output.glob !== 'string' || output.glob === '')) violations.push(`${label} output glob invalid`);
    if (Object.hasOwn(output, 'minFiles') && (!Number.isInteger(output.minFiles) || output.minFiles < 1)) violations.push(`${label} output minFiles invalid`);
    validateCliStringArrays(output, `${label} output`, ['contains', 'jsonKeys', 'arrayNonEmpty'], violations);
    const sortKey = `${output.path ?? ''}\u0000${output.glob ?? ''}\u0000${output.kind ?? ''}`;
    if (previous !== null && previous >= sortKey) violations.push(`${label} outputs must be sorted by path glob and kind`);
    previous = sortKey;
  }
}

function validateCliCommandShape(item, label, allowOutputs, violations) {
  if (!isPlainObject(item)) {
    violations.push(`${label} invalid`);
    return;
  }
  const required = ['id', 'binary', 'kind', 'args', 'exitCode'];
  const allowed = [...required, ...CLI_COMMAND_OPTIONAL_KEYS, ...(allowOutputs ? ['outputs'] : [])];
  if (required.some((key) => !Object.hasOwn(item, key)) || Object.keys(item).some((key) => !allowed.includes(key))) {
    violations.push(`${label} invalid`);
  }
  if (typeof item.id !== 'string' || item.id === '') violations.push(`${label} id invalid`);
  if (typeof item.binary !== 'string' || item.binary === '') violations.push(`${label} binary invalid`);
  if (typeof item.kind !== 'string' || !/^[a-z][a-z0-9-]*$/.test(item.kind)) violations.push(`${label} kind invalid`);
  if (!Array.isArray(item.args) || !item.args.every((arg) => typeof arg === 'string') || item.args.some((arg) => arg === '')) {
    violations.push(`${label} args invalid`);
  }
  if (!Number.isInteger(item.exitCode) || item.exitCode < 0) violations.push(`${label} exitCode invalid`);
  if (Object.hasOwn(item, 'stdoutFirstToken') && (typeof item.stdoutFirstToken !== 'string' || item.stdoutFirstToken === '')) {
    violations.push(`${label} stdoutFirstToken invalid`);
  }
  validateCliStringArrays(item, label, ['stdoutContains', 'stdoutNotContains', 'stderrContains', 'stderrNotContains'], violations);
  if (Array.isArray(item.args)) {
    for (const arg of item.args) validateCliPlaceholders(arg, label, violations);
  }
}

function validateCliFixtureFiles(files, label, violations) {
  if (!Array.isArray(files)) {
    violations.push(`${label} must be array`);
    return;
  }
  let previous = null;
  for (const file of files) {
    if (!fieldKeysEqual(file, ['path', 'content']) || typeof file.path !== 'string' || typeof file.content !== 'string') {
      violations.push(`${label} entry invalid`);
      continue;
    }
    if (!/^\$TMP\/[A-Za-z0-9._-]+$/.test(file.path)) violations.push(`${label} path invalid ${file.path}`);
    if (previous !== null && previous >= file.path) violations.push(`${label} must be sorted by path`);
    previous = file.path;
  }
}

function validateCliWorkflowShape(root, workflow, fixtureIds, checkedBinaries, violations) {
  if (!isPlainObject(workflow)) {
    violations.push('cli.json workflow invalid');
    return;
  }
  const workflowId = typeof workflow.id === 'string' && workflow.id !== '' ? workflow.id : 'invalid';
  const label = `cli.json workflow ${workflowId}`;
  if (!fieldKeysEqual(workflow, ['id', 'fixture', 'files', 'steps'])) violations.push(`${label} invalid`);
  if (typeof workflow.id !== 'string' || workflow.id === '') violations.push(`${label} id invalid`);
  if (typeof workflow.fixture !== 'string' || !fixtureIds.has(workflow.fixture)) violations.push(`${label} fixture invalid`);
  validateCliFixtureFiles(workflow.files, `${label} files`, violations);
  if (!Array.isArray(workflow.steps) || workflow.steps.length === 0) {
    violations.push(`${label} steps must be non-empty array`);
    return;
  }
  const stepIds = new Set();
  for (const step of workflow.steps) {
    const stepId = typeof step?.id === 'string' && step.id !== '' ? step.id : 'invalid';
    const stepLabel = `${label} step ${stepId}`;
    validateCliCommandShape(step, stepLabel, true, violations);
    if (stepIds.has(stepId)) violations.push(`${stepLabel} duplicate id`);
    stepIds.add(stepId);
    if (typeof step?.binary === 'string') {
      const sourceText = validateCliOwnership(root, step.binary, violations, checkedBinaries);
      if (Array.isArray(step.args)) validateCliFlagTokens(step.args, sourceText, step.binary, stepLabel, violations);
      if (Object.hasOwn(step, 'outputs')) validateCliOutputs(step.outputs, stepLabel, violations);
    }
  }
}

export function validateCliContract(root = ROOT) {
  const violations = [];
  const inventory = readJson(root, 'guardrails/inventory.json');
  const checkedBinaries = new Map();
  const cli = readJson(root, 'guardrails/contracts/behavior/cli.json');
  if (cli.version !== 2) violations.push('cli.json version must be 2');
  if (!isPlainObject(cli) || JSON.stringify(Object.keys(cli)) !== JSON.stringify(CLI_TOP_LEVEL_KEYS)) {
    violations.push('cli.json top-level keys must be version,entries,fixtures,commands,workflows');
  }
  const binaries = (cli.entries ?? []).map((entry) => entry.binary);
  if (!Array.isArray(binaries) || binaries.length === 0 || !binaries.every((item, index) => index === 0 || binaries[index - 1] < item)) violations.push('cli.json entries must be sorted by binary');
  const inventoryBinaries = (inventory.cli ?? []).map((entry) => entry.binary);
  const knownBinaries = (inventory.cliKnownUncovered ?? []).map((entry) => entry.binary);
  const probeSet = new Set(binaries);
  const inventorySet = new Set(inventoryBinaries);
  if (probeSet.size !== binaries.length) violations.push('cli.json has duplicate probe binaries');
  for (const binary of inventoryBinaries) if (!probeSet.has(binary)) violations.push(`cli.json missing probe for inventory binary ${binary}`);
  for (const binary of binaries) if (!inventorySet.has(binary)) violations.push(`cli.json probe binary missing from inventory cli: ${binary}`);
  for (const binary of knownBinaries) if (probeSet.has(binary)) violations.push(`cliKnownUncovered binary must not have cli.json probe: ${binary}`);
  const validProbes = new Set();
  for (const entry of cli.entries ?? []) {
    if (!Array.isArray(entry.args) || typeof entry.exitCode !== 'number' || typeof entry.firstToken !== 'string' || entry.firstToken === '') {
      violations.push(`cli.json probe invalid for ${entry.binary}`);
    } else if (inventorySet.has(entry.binary)) validProbes.add(entry.binary);
  }
  const expectedFixtures = [{ id: 'flow', file: 'flow/flow.c', media: 'text' }];
  if (!isDeepStrictEqual(cli.fixtures, expectedFixtures)) violations.push('cli.json fixtures mismatch');
  if (!fileExists(root, 'guardrails/contracts/cli/fixtures/flow/flow.c')) {
    violations.push('cli.json fixture missing guardrails/contracts/cli/fixtures/flow/flow.c');
  }
  const fixtureIds = new Set((Array.isArray(cli.fixtures) ? cli.fixtures : []).map((fixture) => fixture.id));
  const commandIds = Array.isArray(cli.commands) ? cli.commands.map((item) => item?.id) : [];
  const expectedCommandIds = EXPECTED_CLI_COMMANDS.map((item) => item.id);
  if (!isDeepStrictEqual(commandIds, expectedCommandIds)) violations.push('cli.json commands must be sorted exact 25 commands');
  if (Array.isArray(cli.commands)) {
    const seenCommandIds = new Set();
    for (const command of cli.commands) {
      const commandId = typeof command?.id === 'string' && command.id !== '' ? command.id : 'invalid';
      const label = `cli.json command ${commandId}`;
      validateCliCommandShape(command, label, false, violations);
      if (seenCommandIds.has(commandId)) violations.push(`cli.json duplicate command id ${commandId}`);
      seenCommandIds.add(commandId);
      if (typeof command?.binary === 'string') {
        const sourceText = validateCliOwnership(root, command.binary, violations, checkedBinaries);
        if (Array.isArray(command.args)) validateCliFlagTokens(command.args, sourceText, command.binary, label, violations);
      }
      const expected = EXPECTED_CLI_COMMANDS.find((item) => item.id === commandId);
      if (expected !== undefined && !isDeepStrictEqual(command, expected)) violations.push(`${label} mismatch`);
    }
  }
  const workflowIds = Array.isArray(cli.workflows) ? cli.workflows.map((item) => item?.id) : [];
  const expectedWorkflowIds = EXPECTED_CLI_WORKFLOWS.map((item) => item.id);
  if (!isDeepStrictEqual(workflowIds, expectedWorkflowIds)) violations.push('cli.json workflows must be sorted exact 3 workflows');
  if (Array.isArray(cli.workflows)) {
    const seenWorkflowIds = new Set();
    for (const workflow of cli.workflows) {
      const workflowId = typeof workflow?.id === 'string' && workflow.id !== '' ? workflow.id : 'invalid';
      validateCliWorkflowShape(root, workflow, fixtureIds, checkedBinaries, violations);
      if (seenWorkflowIds.has(workflowId)) violations.push(`cli.json duplicate workflow id ${workflowId}`);
      seenWorkflowIds.add(workflowId);
      const expected = EXPECTED_CLI_WORKFLOWS.find((item) => item.id === workflowId);
      if (expected !== undefined && !isDeepStrictEqual(workflow, expected)) violations.push(`cli.json workflow ${workflowId} mismatch`);
    }
  }
  if (!fileExists(root, 'guardrails/scripts/check_cli_contract.py')) violations.push('missing guardrails/scripts/check_cli_contract.py');
  const distro = fileExists(root, 'testDistro.py') ? readText(root, 'testDistro.py') : '';
  if (!distro.includes('check_cli_contract.py')) violations.push('testDistro.py does not run check_cli_contract.py');
  const uncovered = [...new Set([...knownBinaries, ...inventoryBinaries.filter((binary) => !validProbes.has(binary))])].sort();
  return {
    violations,
    cliCoverage: { covered: validProbes.size, total: inventoryBinaries.length + knownBinaries.length, uncovered }
  };
}
