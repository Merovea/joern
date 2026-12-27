import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { resolveCliLauncher } from './live-differential-lib.mjs';
import { runBoundedProcess, sanitizedEnvironment } from './live-differential-process.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const LANGUAGE_MAP = {
  abap: 'ABAP',
  c: 'NEWC',
  csharp: 'CSHARPSRC',
  go: 'GOLANG',
  java: 'JAVASRC',
  jimple: 'JAVA',
  javascript: 'JSSRC',
  kotlin: 'KOTLIN',
  php: 'PHP',
  python: 'PYTHONSRC',
  ruby: 'RUBYSRC',
  rust: 'RUST',
  swift: 'SWIFTSRC'
};
const QUERY_SCRIPT = String.raw`import _root_.io.joern.joerncli.CpgBasedTool
import _root_.io.joern.dataflowengineoss.language.*
import _root_.io.joern.dataflowengineoss.queryengine.EngineContext
import _root_.io.joern.dataflowengineoss.DefaultSemantics
import _root_.io.shiftleft.codepropertygraph.generated.Cpg
import _root_.io.shiftleft.semanticcpg.language.*
import _root_.io.shiftleft.semanticcpg.language.{ICallResolver, NoResolve}
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Paths}

@main def main(cpgPath: String, outFile: String, flow: String): Unit = {
  val cpg = CpgBasedTool.loadFromFile(cpgPath)
  try {
    CpgBasedTool.addDataFlowOverlayIfNonExistent(cpg)(DefaultSemantics())
    val flowList =
      if (flow == "true") {
        implicit val resolver: ICallResolver = NoResolve
        implicit val context: EngineContext = EngineContext()
        cpg.call.nameExact("sink").reachableByFlows(cpg.identifier.nameExact("source")).l
          .map(path => path.resultPairs().map(_._1))
          .distinct
          .sortBy(_.mkString("\u0000"))
      } else List.empty[List[String]]
    val result = ujson.Obj(
      "version" -> 1,
      "queries" -> ujson.Obj(
        "calls" -> cpg.call.name.l.filter(_.nonEmpty).sorted,
        "files" -> cpg.file.name.l.map { name =>
          val parts = name.replace('\\', '/').split('/').filter(_.nonEmpty)
          if (parts.isEmpty) "/" else parts.last
        }.filter(_.nonEmpty).distinct.sorted,
        "identifiers" -> cpg.identifier.name.l.filter(_.nonEmpty).sorted,
        "literals" -> cpg.literal.code.l.filter(_.nonEmpty).sorted,
        "locals" -> cpg.local.name.l.filter(_.nonEmpty).sorted,
        "methods" -> cpg.method.fullName.l.filter(_.nonEmpty).sorted,
        "overlays" -> cpg.metaData.l.flatMap { node => node.properties.get("OVERLAYS") match { case Some(values: Iterable[?]) => values.collect { case value: String if value.nonEmpty => value }; case Some(value: String) if value.nonEmpty => List(value); case _ => List.empty[String] } }.distinct.sorted,
        "parameters" -> cpg.parameter.name.l.filter(_.nonEmpty).sorted,
        "typeDecls" -> cpg.typeDecl.fullName.l.filter(_.nonEmpty).sorted,
        "typeFullNames" -> cpg.all.l.flatMap { node => node.properties.get("TYPE_FULL_NAME") match { case Some(value: String) if value.nonEmpty => List(value); case _ => List.empty[String] } }.distinct.sorted
      ),
      "flows" -> flowList
    )
    Files.writeString(Paths.get(outFile), ujson.write(result, indent = 2) + "\n", StandardCharsets.UTF_8)
  } finally {
    cpg.close()
  }
}
`;

function parseFlags(args, required) {
  if (args.length !== required.length * 2) return null;
  const flags = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!required.includes(flag) || value === undefined || Object.hasOwn(flags, flag)) return null;
    flags[flag] = value;
  }
  return required.every((key) => Object.hasOwn(flags, key)) ? flags : null;
}

function binDirectory() {
  return process.env.JOERN_LIVE_DIFFERENTIAL_BIN_DIR || join(ROOT, 'joern-cli/target/universal/stage/bin');
}

function launcherCommand(launcher, args) {
  if (process.platform !== 'win32') {
    try {
      if ((statSync(launcher).mode & 0o111) === 0) return ['sh', [launcher, ...args]];
    } catch {
      return [launcher, args];
    }
  }
  return [launcher, args];
}

async function runTool(binary, args, cwd) {
  const launcher = resolveCliLauncher(binDirectory(), binary);
  if (launcher === null) throw new Error('tool missing');
  const [command, commandArgs] = launcherCommand(launcher, args);
  const result = await runBoundedProcess(command, commandArgs, {
    cwd,
    env: sanitizedEnvironment([], process.env, { JOERN_LIVE_DIFFERENTIAL_BIN_DIR: binDirectory() }),
    timeoutMs: 300000,
    maxOutputBytes: 1048576,
    detached: false
  });
  if (result.missing || result.error !== undefined || result.timedOut || result.overflowed || result.status !== 0) {
    throw new Error('tool failed');
  }
}

function collectJavaFiles(directory, prefix = '') {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)) {
    const relative = prefix === '' ? entry.name : prefix + '/' + entry.name;
    if (entry.isDirectory()) files.push(...collectJavaFiles(join(directory, entry.name), relative));
    else if (entry.isFile() && entry.name.endsWith('.java')) files.push(join(directory, ...relative.split('/')));
  }
  return files;
}

async function runJavac(inputDirectory, classesDirectory) {
  const javaFiles = collectJavaFiles(inputDirectory);
  if (javaFiles.length === 0) throw new Error('java source missing');
  mkdirSync(classesDirectory, { recursive: true });
  const result = await runBoundedProcess('javac', ['-g', '-d', classesDirectory, ...javaFiles], {
    cwd: inputDirectory,
    env: sanitizedEnvironment([], process.env),
    timeoutMs: 120000,
    maxOutputBytes: 1048576,
    detached: false
  });
  if (result.missing || result.error !== undefined || result.timedOut || result.overflowed || result.status !== 0) {
    throw new Error('javac failed');
  }
}

async function handleParse(args) {
  const flags = parseFlags(args, ['--input', '--language', '--preparation', '--output']);
  if (flags === null || !['none', 'compile-java'].includes(flags['--preparation'])) throw new Error('usage');
  const mapped = LANGUAGE_MAP[flags['--language']];
  if (mapped === undefined) throw new Error('language');
  const output = resolve(flags['--output']);
  mkdirSync(dirname(output), { recursive: true });
  let inputPath = resolve(flags['--input']);
  if (flags['--preparation'] === 'compile-java') {
    const classesDir = join(dirname(output), 'classes');
    await runJavac(inputPath, classesDir);
    inputPath = classesDir;
  }
  await runTool('joern-parse', [inputPath, '--language', mapped, '-o', output], dirname(output));
}

async function handleExport(args) {
  const flags = parseFlags(args, ['--cpg', '--representation', '--format', '--output']);
  if (flags === null) throw new Error('usage');
  const output = resolve(flags['--output']);
  mkdirSync(dirname(output), { recursive: true });
  await runTool('joern-export', [resolve(flags['--cpg']), '--repr', flags['--representation'], '--format', flags['--format'], '-o', output], dirname(output));
}

async function handleQuery(args) {
  const flags = parseFlags(args, ['--cpg', '--flow', '--output']);
  if (flags === null || !['true', 'false'].includes(flags['--flow'])) throw new Error('usage');
  const output = resolve(flags['--output']);
  mkdirSync(dirname(output), { recursive: true });
  const scriptDirectory = mkdtempSync(join(tmpdir(), 'live-differential-script-'));
  try {
    const scriptPath = join(scriptDirectory, 'query.sc');
    writeFileSync(scriptPath, QUERY_SCRIPT, 'utf8');
    await runTool('joern', [
      '--script', scriptPath,
      '--param', `cpgPath=${resolve(flags['--cpg'])}`,
      '--param', `outFile=${output}`,
      '--param', `flow=${flags['--flow']}`
    ], dirname(output));
  } finally {
    rmSync(scriptDirectory, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const subcommand = args[0];
  if (subcommand === 'parse') return handleParse(args.slice(1));
  if (subcommand === 'export') return handleExport(args.slice(1));
  if (subcommand === 'query') return handleQuery(args.slice(1));
  throw new Error('usage');
}

main().catch(() => {
  const args = process.argv.slice(2);
  const subcommand = args[0] && ['parse', 'export', 'query'].includes(args[0]) ? args[0] : 'usage';
  process.stderr.write(`live differential scala provider: ${subcommand} failed\n`);
  process.exitCode = 1;
});
