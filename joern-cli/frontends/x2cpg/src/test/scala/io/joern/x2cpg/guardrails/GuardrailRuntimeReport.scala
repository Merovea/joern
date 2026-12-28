package io.joern.x2cpg.guardrails

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}

object GuardrailRuntimeReport {

  private def write(root: Path, lane: String, id: String, value: ujson.Value): Unit = {
    val directory = root.resolve(s"guardrails/reports/$lane/runtime")
    Files.createDirectories(directory)
    Files.writeString(directory.resolve(s"$id.json"), ujson.write(value, indent = 2) + "\n", StandardCharsets.UTF_8)
  }

  def writeFuzz(
    root: Path,
    frontend: String,
    kind: String,
    nightly: Boolean,
    seedCount: Int,
    casesPerSeed: Int,
    validInputs: Int,
    hostileInputs: Int,
    generatedInputs: Int,
    baselineInputs: Int,
    totalInputs: Int
  ): Unit =
    write(
      root,
      "fuzz",
      frontend,
      ujson.Obj(
        "version"         -> 1,
        "lane"            -> "fuzz",
        "frontend"        -> frontend,
        "kind"            -> kind,
        "nightly"         -> nightly,
        "seedCount"       -> seedCount,
        "casesPerSeed"    -> casesPerSeed,
        "validInputs"     -> validInputs,
        "hostileInputs"   -> hostileInputs,
        "generatedInputs" -> generatedInputs,
        "baselineInputs"  -> baselineInputs,
        "totalInputs"     -> totalInputs
      )
    )

  def writeChaos(
    root: Path,
    scenario: String,
    dependency: String,
    handler: String,
    testClass: String,
    testName: String
  ): Unit =
    write(
      root,
      "chaos",
      scenario,
      ujson.Obj(
        "version"    -> 1,
        "lane"       -> "chaos",
        "scenario"   -> scenario,
        "dependency" -> dependency,
        "handler"    -> handler,
        "testClass"  -> testClass,
        "testName"   -> testName
      )
    )

  def writeDst(
    root: Path,
    scenario: String,
    mode: String,
    scenarioSeeds: List[Int],
    rules: List[String],
    faults: List[String]
  ): Unit =
    write(
      root,
      "dst",
      scenario,
      ujson.Obj(
        "version"       -> 1,
        "lane"          -> "dst",
        "scenario"      -> scenario,
        "mode"          -> mode,
        "scenarioSeeds" -> ujson.Arr(scenarioSeeds.map(value => ujson.Num(value.toDouble))*),
        "rules"         -> ujson.Arr(rules.map(value => ujson.Str(value))*),
        "faults"        -> ujson.Arr(faults.map(value => ujson.Str(value))*)
      )
    )

}
