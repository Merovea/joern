import process from 'node:process';
import { cliMain, fileExists, readJson, readText, ROOT, violationsToError } from './lib.mjs';

function providerCommand(mutant) {
  if (mutant.language === 'scala') return mutant.providers?.scala?.testCommand;
  return mutant.providers?.default?.testCommand;
}

export function checkMutation(root = ROOT) {
  const violations = [];
  const config = readJson(root, 'guardrails/mutation/config.json');
  if (config.version !== 1) violations.push('mutation config version must be 1');
  if (!Number.isInteger(config.floor) || config.floor < 80 || config.floor > 100) violations.push('mutation floor must be integer >= 80');
  if (!Number.isInteger(config.coverageFloor) || config.coverageFloor !== 100) violations.push('mutation coverageFloor must be integer 100');
  const ids = new Set();
  const mutants = config.mutants ?? [];
  for (const mutant of mutants) {
    if (typeof mutant.id !== 'string' || mutant.id === '' || ids.has(mutant.id)) violations.push(`invalid or duplicate mutant ${JSON.stringify(mutant.id)}`);
    ids.add(mutant.id);
    if (!['smoke', 'full'].includes(mutant.tier)) violations.push(`mutant ${mutant.id} tier invalid`);
    if (!['javascript', 'scala'].includes(mutant.language)) violations.push(`mutant ${mutant.id} language invalid`);
    if (typeof mutant.find !== 'string' || mutant.find === '' || typeof mutant.replace !== 'string' || mutant.find === mutant.replace) violations.push(`mutant ${mutant.id} find/replace invalid`);
    if (typeof mutant.reason !== 'string' || mutant.reason === '') violations.push(`mutant ${mutant.id} reason missing`);
    if (!fileExists(root, mutant.file)) violations.push(`mutant ${mutant.id} file missing: ${mutant.file}`);
    else {
      const text = readText(root, mutant.file);
      const count = text.split(mutant.find).length - 1;
      if (count !== 1) violations.push(`mutant ${mutant.id} find literal occurs ${count} times in ${mutant.file}`);
    }
    const command = providerCommand(mutant);
    if (!Array.isArray(command) || command.length === 0 || !command.every((item) => typeof item === 'string' && item !== '')) violations.push(`mutant ${mutant.id} missing provider testCommand argv`);
    if (mutant.language === 'scala' && command?.[0] === 'node' && !fileExists(root, command[1])) violations.push(`mutant ${mutant.id} test command script missing: ${command[1]}`);
  }
  const smoke = mutants.filter((mutant) => mutant.tier === 'smoke');
  const full = mutants.filter((mutant) => mutant.tier === 'full');
  if (smoke.length !== 6) violations.push(`mutation smoke tier must have 6 mutants, got ${smoke.length}`);
  if (smoke.filter((mutant) => mutant.language === 'scala').length !== 4) violations.push('mutation smoke tier must have 4 Scala mutants');
  if (smoke.filter((mutant) => mutant.language === 'javascript').length !== 2) violations.push('mutation smoke tier must have 2 JavaScript mutants');
  if (full.length !== 4 || !full.every((mutant) => mutant.language === 'scala')) violations.push('mutation full tier must add 4 Scala mutants');
  if (mutants.length !== 10) violations.push(`mutation manifest must contain 10 mutants, got ${mutants.length}`);
  for (const rel of ['guardrails/scripts/mutation.mjs', 'guardrails/scripts/sbt-test.mjs']) {
    if (!fileExists(root, rel)) violations.push(`missing ${rel}`);
  }
  return { violations };
}

cliMain(import.meta.url, () => {
  const result = checkMutation(ROOT);
  if (result.violations.length > 0) {
    process.stderr.write(`${violationsToError('check-mutation', result.violations).message}\n`);
    return 1;
  }
  const config = readJson(ROOT, 'guardrails/mutation/config.json');
  process.stdout.write(`mutation: ${config.mutants.length} mutants, floor ${config.floor}\n`);
  return 0;
});
