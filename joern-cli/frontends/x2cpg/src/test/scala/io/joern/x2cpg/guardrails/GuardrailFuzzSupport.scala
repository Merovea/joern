package io.joern.x2cpg.guardrails

import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.semanticcpg.language.*

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import java.util.Base64
import scala.util.{Failure, Success, Try}

object GuardrailFuzzSupport {

  final case class FuzzTarget(
    frontend: String,
    kind: String,
    corpusKeys: List[String],
    validKeys: List[String],
    minCpgInputs: Int,
    validBaseline: List[String]
  )

  private def root(): Path = GuardrailRepoRoot.resolve()

  private def configJson(): ujson.Value =
    ujson.read(Files.readString(root().resolve("guardrails/fuzz/config.json"), StandardCharsets.UTF_8))

  private def corpusJson(): ujson.Value =
    ujson.read(Files.readString(root().resolve("guardrails/fuzz/corpus.json"), StandardCharsets.UTF_8))

  private def stringList(value: ujson.Value): List[String] = value.arr.map(_.str).toList

  private def targetFromJson(value: ujson.Value): FuzzTarget = {
    val scalaProvider = value("providers")("scala")
    FuzzTarget(
      value("frontend").str,
      value("kind").str,
      stringList(value("corpusKeys")),
      value.obj.get("validKeys").map(stringList).getOrElse(Nil),
      value("minCpgInputs").num.toInt,
      scalaProvider.obj.get("validBaseline").map(stringList).getOrElse(Nil)
    )
  }

  def target(frontend: String): FuzzTarget =
    configJson()("targets").arr.map(targetFromJson).find(_.frontend == frontend).getOrElse {
      throw new IllegalArgumentException(s"missing fuzz target $frontend")
    }

  private def nightly: Boolean = sys.env.get("GUARDRAILS_FUZZ_NIGHTLY").contains("1")

  private def seeds(): (List[Int], Int) = {
    val config   = configJson()
    val seedKey  = if (nightly) "nightlySeeds" else "seeds"
    val casesKey = if (nightly) "nightlyCasesPerSeed" else "casesPerSeed"
    (config(seedKey).arr.map(_.num.toInt).toList, config(casesKey).num.toInt)
  }

  def validEntries(frontend: String): List[String] = {
    val corpus      = corpusJson()
    val targetValue = target(frontend)
    targetValue.validKeys.flatMap { key =>
      corpus("valid").obj.get(key).map(stringList).getOrElse(Nil)
    }
  }

  def hostileEntries(frontend: String): List[String] = {
    val corpus      = corpusJson()
    val targetValue = target(frontend)
    targetValue.corpusKeys.flatMap { key =>
      corpus("hostile").obj.get(key).map(stringList).getOrElse(Nil)
    }
  }

  def decode(entry: String): Array[Byte] = Base64.getDecoder.decode(entry.stripPrefix("base64:"))

  def generateMutations(pool: List[String], seed: Int, count: Int): List[String] = {
    if (pool.isEmpty) Nil
    else {
      var state = (seed.toLong * 2654435761L) & 0x7fffffffL
      (0 until count).toList.map { _ =>
        state = (state * 1103515245L + 12345L) & 0x7fffffffL
        val base = pool((state % pool.size).toInt)
        state = (state * 1103515245L + 12345L) & 0x7fffffffL
        val cut    = (state % (base.length + 1)).toInt
        val prefix = base.take(cut)
        state = (state * 1103515245L + 12345L) & 0x7fffffffL
        val suffix = if ((state & 1L) == 0L) "\u0000" else "{"
        prefix + suffix
      }
    }
  }

  def generateByteMutations(pool: List[Array[Byte]], seed: Int, count: Int): List[Array[Byte]] = {
    if (pool.isEmpty) Nil
    else {
      var state = (seed.toLong * 2654435761L) & 0x7fffffffL
      (0 until count).toList.map { _ =>
        state = (state * 1103515245L + 12345L) & 0x7fffffffL
        val base = pool((state % pool.size).toInt)
        state = (state * 1103515245L + 12345L) & 0x7fffffffL
        val cut = (state % (base.length + 1)).toInt
        state = (state * 1103515245L + 12345L) & 0x7fffffffL
        val suffix = if ((state & 1L) == 0L) 0.toByte else 0x7a.toByte
        base.take(cut) ++ Array(suffix)
      }
    }
  }

  private def queryable(cpg: Cpg): Boolean = {
    cpg.method.name.l
    cpg.file.name.l
    true
  }

  private def generatedSourceInputs(target: FuzzTarget): List[String] = {
    val (allSeeds, count) = seeds()
    val pool              = validEntries(target.frontend).filterNot(_.startsWith("base64:")) ++
      hostileEntries(target.frontend).filterNot(_.startsWith("base64:"))
    allSeeds.flatMap(seed => generateMutations(pool, seed, count))
  }

  private def verifyGoldenVectors(): Unit = {
    val vectors = ujson.read(
      Files.readString(root().resolve("guardrails/contracts/differential/fuzz-vectors.json"), StandardCharsets.UTF_8)
    )
    vectors("source").arr.foreach { vector =>
      val pool      = stringList(vector("pool"))
      val seed      = vector("seed").num.toInt
      val count     = vector("count").num.toInt
      val generated = generateMutations(pool, seed, count)
      val expected  = stringList(vector("expected"))
      require(generated == expected, s"source fuzz golden vector mismatch for seed $seed")
    }
    vectors("bytecode").arr.foreach { vector =>
      val pool      = stringList(vector("poolBase64")).map(entry => Base64.getDecoder.decode(entry))
      val seed      = vector("seed").num.toInt
      val count     = vector("count").num.toInt
      val generated = generateByteMutations(pool, seed, count).map(bytes => Base64.getEncoder.encodeToString(bytes))
      val expected  = stringList(vector("expectedBase64"))
      require(generated == expected, s"bytecode fuzz golden vector mismatch for seed $seed")
    }
  }

  def runSourceTarget(frontend: String, handleInput: String => Try[Cpg]): Unit = {
    verifyGoldenVectors()
    val targetValue   = target(frontend)
    val validInputs   = validEntries(frontend)
    val hostileInputs = hostileEntries(frontend) ++ generatedSourceInputs(targetValue)
    var successCount  = 0
    validInputs.foreach { input =>
      handleInput(input) match {
        case Success(cpg) =>
          require(queryable(cpg), s"$frontend valid input produced a non-queryable CPG")
          require(
            cpg.method.name.l.nonEmpty || cpg.file.name.l.nonEmpty || cpg.graph.allNodes.nonEmpty,
            s"$frontend valid input produced an empty CPG"
          )
          successCount += 1
        case Failure(error) =>
          throw new AssertionError(s"$frontend valid input failed: ${error.getMessage}", error)
      }
    }
    hostileInputs.foreach { input =>
      handleInput(input) match {
        case Success(cpg) =>
          require(queryable(cpg), s"$frontend hostile input produced a non-queryable CPG")
          successCount += 1
        case Failure(error) =>
          require(
            error.isInstanceOf[Exception] || error.isInstanceOf[RuntimeException],
            s"$frontend hostile input failed with non-Exception ${error.getClass.getName}"
          )
      }
    }
    require(
      successCount >= targetValue.minCpgInputs,
      s"$frontend produced $successCount queryable CPGs, floor ${targetValue.minCpgInputs}"
    )
    val (seedValues, caseCount) = seeds()
    val validCount              = validInputs.length
    val hostileCount            = hostileEntries(frontend).length
    val generatedCount          = seedValues.length * caseCount
    GuardrailRuntimeReport.writeFuzz(
      root(),
      frontend,
      targetValue.kind,
      nightly,
      seedValues.length,
      caseCount,
      validCount,
      hostileCount,
      generatedCount,
      0,
      validCount + hostileCount + generatedCount
    )
  }

  def runBytecodeTarget(
    frontend: String,
    baselineResources: List[Array[Byte]],
    handleBytes: Array[Byte] => Try[Cpg]
  ): Unit = {
    verifyGoldenVectors()
    val targetValue = target(frontend)
    val validBytes  = validEntries(frontend).map(decode(_))
    val allValid    = validBytes ++ baselineResources
    allValid.foreach { bytes =>
      handleBytes(bytes) match {
        case Success(cpg) =>
          try {
            require(cpg.graph.allNodes.nonEmpty, s"$frontend valid bytecode produced an empty CPG")
            require(queryable(cpg), s"$frontend valid bytecode CPG is not queryable")
          } finally cpg.close()
        case Failure(error) =>
          throw new AssertionError(s"$frontend valid bytecode failed: ${error.getMessage}", error)
      }
    }
    val hostileBytes      = hostileEntries(frontend).map(decode(_))
    val (allSeeds, cases) = seeds()
    val pool              = validBytes ++ hostileBytes
    val generatedBytes    = allSeeds.flatMap(seed => generateByteMutations(pool, seed, cases))
    val hostileInputs     = hostileBytes ++ generatedBytes
    hostileInputs.foreach { bytes =>
      handleBytes(bytes) match {
        case Success(cpg) =>
          try require(queryable(cpg), s"$frontend hostile bytecode CPG is not queryable")
          finally cpg.close()
        case Failure(error) =>
          require(
            error.isInstanceOf[Exception] || error.isInstanceOf[RuntimeException],
            s"$frontend hostile bytecode failed with non-Exception ${error.getClass.getName}"
          )
      }
    }
    require(
      allValid.size >= targetValue.minCpgInputs,
      s"$frontend valid bytecode count ${allValid.size} below floor ${targetValue.minCpgInputs}"
    )
    val validCount     = validBytes.length
    val hostileCount   = hostileBytes.length
    val generatedCount = generatedBytes.length
    val baselineCount  = baselineResources.length
    GuardrailRuntimeReport.writeFuzz(
      root(),
      frontend,
      targetValue.kind,
      nightly,
      allSeeds.length,
      cases,
      validCount,
      hostileCount,
      generatedCount,
      baselineCount,
      validCount + hostileCount + generatedCount + baselineCount
    )
  }

}
