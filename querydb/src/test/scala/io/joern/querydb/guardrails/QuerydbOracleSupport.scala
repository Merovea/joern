package io.joern.querydb.guardrails

import io.joern.console.{Query, QueryBundle}
import io.joern.dataflowengineoss.queryengine.EngineContext
import io.joern.suites.QDBArgumentProvider
import io.joern.util.QueryUtil
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.codepropertygraph.generated.nodes.StoredNode
import io.joern.dataflowengineoss.language.*
import io.shiftleft.semanticcpg.language.*
import io.shiftleft.semanticcpg.language.{ICallResolver, NoResolve}

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path, Paths}
import java.security.MessageDigest

object QuerydbOracleSupport {

  private implicit val resolver: ICallResolver      = NoResolve
  private implicit val engineContext: EngineContext = EngineContext()

  final case class ScannerConfig(
    id: String,
    language: String,
    frontend: String,
    queries: List[String],
    fixtureFiles: List[String],
    expected: String
  )

  private def repositoryRoot(): Path = {
    sys.env.get("JOERN_REPO_ROOT").map(Paths.get(_)).getOrElse {
      var current = Paths.get("").toAbsolutePath
      while (current != null && !Files.exists(current.resolve("guardrails/inventory.json"))) {
        current = current.getParent
      }
      if (current == null) throw new IllegalStateException("repository root marker guardrails/inventory.json not found")
      current
    }
  }

  private def oracleDirectory(): Path = repositoryRoot().resolve("guardrails/contracts/querydb")

  private def readJsonFile(path: Path): ujson.Value = {
    if (!Files.exists(path)) throw new IllegalStateException(s"missing file ${path}")
    ujson.read(Files.readString(path, StandardCharsets.UTF_8))
  }

  private def config(): ujson.Value =
    readJsonFile(repositoryRoot().resolve("guardrails/contracts/querydb/config.json"))

  private def traversalJson(): ujson.Value =
    readJsonFile(repositoryRoot().resolve("guardrails/contracts/querydb/traversal.json"))

  private def schemaDefaults(): Map[String, ujson.Value] = {
    val schema = readJsonFile(repositoryRoot().resolve("guardrails/contracts/cpg-schema.json"))
    schema("propertyDefaults").obj.toMap
  }

  def scannerIds(): List[String] = config()("scanners").arr.map(entry => entry("id").str).toList

  def scannerIdsForFrontend(frontend: String): List[String] = {
    config()("scanners").arr
      .filter(entry => entry("frontend").str == frontend)
      .map(entry => entry("id").str)
      .toList
      .sorted
  }

  def scannerConfig(scannerId: String): ScannerConfig = {
    val entry = config()("scanners").arr
      .find(candidate => candidate("id").str == scannerId)
      .getOrElse(throw new IllegalArgumentException(s"missing querydb scanner $scannerId"))
    ScannerConfig(
      scannerId,
      entry("language").str,
      entry("frontend").str,
      entry("queries").arr.map(value => value.str).toList,
      entry("fixtureFiles").arr.map(value => value.str).toList,
      entry("expected").str
    )
  }

  def normalizeFixtureText(text: String): String = {
    val normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    normalized.replaceAll("\\n+$", "") + "\n"
  }

  def fixtureText(relativePath: String): String = {
    val path = oracleDirectory().resolve(relativePath)
    if (!Files.exists(path)) throw new IllegalStateException(s"missing querydb fixture $relativePath")
    normalizeFixtureText(Files.readString(path, StandardCharsets.UTF_8))
  }

  def fixtureFiles(scannerId: String): List[(String, String)] =
    scannerConfig(scannerId).fixtureFiles.map(relativePath => relativePath -> fixtureText(relativePath))

  def fixtureFilename(relativePath: String): String = relativePath.split('/').last

  private def sha256Hex(text: String): String = {
    val digest = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))
    digest.map(byteValue => f"${byteValue & 0xff}%02x").mkString
  }

  private def canonicalString(value: String): String = {
    val builder = new StringBuilder
    builder.append('"')
    for (index <- 0 until value.length) {
      val charValue = value.charAt(index)
      val code      = charValue.toInt
      if (charValue == '"') builder.append("\\\"")
      else if (charValue == '\\') builder.append("\\\\")
      else if (code < 0x20 || code >= 0x7f) {
        val hex = Integer.toHexString(code)
        builder.append("\\u").append("0" * (4 - hex.length)).append(hex)
      } else builder.append(charValue)
    }
    builder.append('"')
    builder.result()
  }

  def canonicalJson(value: ujson.Value): String = value match {
    case ujson.Null               => "null"
    case ujson.Str(stringValue)   => canonicalString(stringValue)
    case booleanValue: ujson.Bool => if (booleanValue.value) "true" else "false"
    case numberValue: ujson.Num   =>
      val number = numberValue.value
      require(number.isWhole, s"canonical JSON requires integer number, got $number")
      require(
        number >= -9007199254740991.0 && number <= 9007199254740991.0,
        s"canonical JSON integer out of range: $number"
      )
      number.toLong.toString
    case arrayValue: ujson.Arr  => arrayValue.value.map(canonicalJson).mkString("[", ",", "]")
    case objectValue: ujson.Obj =>
      val entries = objectValue.value.keys.toList.sorted.map { key =>
        s"${canonicalString(key)}:${canonicalJson(objectValue.value(key))}"
      }
      entries.mkString("{", ",", "}")
  }

  private val forbiddenPatterns: List[scala.util.matching.Regex] = List(
    """(?:^|[\s"'(=,:;])[A-Za-z]:[\\/]""".r,
    """(?:^|[\s"'(=,:;])/(?:Users|home|tmp|var/folders)/""".r,
    """(?i)(?:^|[\\/])users[\\/]""".r,
    """rustc_fingerprint""".r,
    """rustc \d+\.\d+\.\d+""".r,
    """x86_64-pc-windows-msvc""".r,
    """target[\\/]\.rustc_info\.json""".r
  )

  private def verifyCanonicalJsonVector(): Unit = {
    val vector   = ujson.Obj("b" -> ujson.Str("é\n\"\\\u0001"), "a" -> ujson.Bool(true))
    val expected = "{\"a\":true,\"b\":\"\\u00e9\\u000a\\\"\\\\\\u0001\"}"
    require(canonicalJson(vector) == expected, "canonical JSON vector mismatch")
  }

  private def ensureNoForbidden(value: ujson.Value, label: String, propertyName: String): Unit = value match {
    case ujson.Str(stringValue) =>
      forbiddenPatterns.foreach { pattern =>
        require(
          pattern.findFirstIn(stringValue).isEmpty,
          s"evidence $label.$propertyName contains forbidden host/path data"
        )
      }
    case arrayValue: ujson.Arr => arrayValue.value.foreach(item => ensureNoForbidden(item, label, propertyName))
    case _                     => ()
  }

  private def normalizedInteger(value: Long): ujson.Num = {
    require(
      value >= -9007199254740991L && value <= 9007199254740991L,
      s"integer outside safe canonical JSON range: $value"
    )
    ujson.Num(value.toDouble)
  }

  private def normalizeString(label: String, propertyName: String, value: String): String = {
    val normalizedLf = value.replace("\r\n", "\n").replace("\r", "\n")
    if ((label == "FILE" && propertyName == "NAME") || propertyName == "FILENAME") {
      val parts = normalizedLf.replace('\\', '/').split('/').filter(_.nonEmpty)
      if (parts.isEmpty) "/" else parts.last
    } else if (label == "CONFIG_FILE" && propertyName == "NAME") normalizedLf.replace('\\', '/')
    else normalizedLf
  }

  private def normalizedValue(label: String, propertyName: String, value: Any): ujson.Value = value match {
    case None                  => ujson.Null
    case Some(inner)           => normalizedValue(label, propertyName, inner)
    case booleanValue: Boolean => ujson.Bool(booleanValue)
    case value: ujson.Bool     => ujson.Bool(value.value)
    case value: ujson.Str      => ujson.Str(normalizeString(label, propertyName, value.str))
    case value: ujson.Num      =>
      require(value.value.isWhole, s"unsupported fractional number for $label.$propertyName")
      normalizedInteger(value.value.toLong)
    case intValue: Int                   => normalizedInteger(intValue.toLong)
    case longValue: Long                 => normalizedInteger(longValue)
    case shortValue: Short               => normalizedInteger(shortValue.toLong)
    case byteValue: Byte                 => normalizedInteger(byteValue.toLong)
    case value: java.lang.Boolean        => ujson.Bool(value.booleanValue)
    case value: java.lang.Integer        => normalizedInteger(value.longValue)
    case value: java.lang.Long           => normalizedInteger(value.longValue)
    case stringValue: String             => ujson.Str(normalizeString(label, propertyName, stringValue))
    case values: scala.collection.Set[?] =>
      val mapped = values.toList.map(item => normalizedValue(label, propertyName, item)).sortBy(canonicalJson)
      ujson.Arr.from(mapped)
    case values: scala.collection.Seq[?] =>
      ujson.Arr.from(values.map(item => normalizedValue(label, propertyName, item)))
    case values: Array[?] => ujson.Arr.from(values.toList.map(item => normalizedValue(label, propertyName, item)))
    case value: ujson.Arr => ujson.Arr.from(value.value.map(item => normalizedValue(label, propertyName, item)))
    case value: ujson.Obj => normalizeProperties(label, value.obj, schemaDefaults())
    case other => throw new IllegalArgumentException(s"unsupported property value for $label.$propertyName: $other")
  }

  private def excludedProperty(label: String, propertyName: String): Boolean =
    label == "META_DATA" && (propertyName == "HASH" || propertyName == "ROOT")

  def normalizeProperties(
    label: String,
    rawProperties: collection.Map[String, ujson.Value],
    defaults: Map[String, ujson.Value]
  ): ujson.Obj = {
    val entries = rawProperties.toList
      .filterNot { case (propertyName, value) =>
        excludedProperty(label, propertyName) || value == ujson.Null
      }
      .sortBy(_._1)
      .flatMap { case (propertyName, rawValue) =>
        val normalized = normalizedValue(label, propertyName, rawValue)
        if (normalized == ujson.Null || defaults.get(propertyName).contains(normalized)) None
        else {
          ensureNoForbidden(normalized, label, propertyName)
          Some(propertyName -> normalized)
        }
      }
    ujson.Obj.from(entries)
  }

  def normalizeEvidenceNode(node: StoredNode, defaults: Map[String, ujson.Value]): ujson.Obj = {
    val label   = node.label
    val entries = node.properties.toList
      .filterNot { case (propertyName, value) =>
        excludedProperty(label, propertyName) || value == null || value == None
      }
      .sortBy(_._1)
      .flatMap { case (propertyName, rawValue) =>
        val normalized = normalizedValue(label, propertyName, rawValue)
        if (normalized == ujson.Null || defaults.get(propertyName).contains(normalized)) None
        else {
          ensureNoForbidden(normalized, label, propertyName)
          Some(propertyName -> normalized)
        }
      }
    ujson.Obj("label" -> ujson.Str(label), "properties" -> ujson.Obj.from(entries))
  }

  private def verifyCanonicalConfigVector(defaults: Map[String, ujson.Value]): Unit = {
    val canonical            = config()("canonical")
    val label                = canonical("label").str
    val normalizedProperties = normalizeProperties(label, canonical("input").obj, defaults)
    val normalizedRecord     = ujson.Obj("label" -> ujson.Str(label), "properties" -> normalizedProperties)
    require(
      canonicalJson(normalizedProperties) == canonicalJson(canonical("output")),
      "canonical normalized properties mismatch"
    )
    require(canonicalJson(normalizedRecord) == canonical("canonicalJson").str, "canonical JSON record mismatch")
  }

  private def bundleFor(scannerId: String): QueryBundle = scannerId match {
    case "android/ArbitraryFileWrites"            => io.joern.scanners.android.ArbitraryFileWrites
    case "android/ExternalStorage"                => io.joern.scanners.android.ExternalStorage
    case "android/Intents"                        => io.joern.scanners.android.Intents
    case "android/JavaScriptInterface"            => io.joern.scanners.android.JavaScriptInterface
    case "android/Misconfigurations"              => io.joern.scanners.android.Misconfigurations
    case "android/RootDetection"                  => io.joern.scanners.android.RootDetection
    case "android/UnprotectedAppParts"            => io.joern.scanners.android.UnprotectedAppParts
    case "android/UnsafeReflection"               => io.joern.scanners.android.UnsafeReflection
    case "c/CopyLoops"                            => io.joern.scanners.c.CopyLoops
    case "c/CredentialDrop"                       => io.joern.scanners.c.CredentialDrop
    case "c/DangerousFunctions"                   => io.joern.scanners.c.DangerousFunctions
    case "c/FileOpRace"                           => io.joern.scanners.c.FileOpRace
    case "c/HeapBasedOverflow"                    => io.joern.scanners.c.HeapBasedOverflow
    case "c/IntegerTruncations"                   => io.joern.scanners.c.IntegerTruncations
    case "c/Metrics"                              => io.joern.scanners.c.Metrics
    case "c/MissingLengthCheck"                   => io.joern.scanners.c.MissingLengthCheck
    case "c/NullTermination"                      => io.joern.scanners.c.NullTermination
    case "c/RetvalChecks"                         => io.joern.scanners.c.RetvalChecks
    case "c/SignedLeftShift"                      => io.joern.scanners.c.SignedLeftShift
    case "c/SocketApi"                            => io.joern.scanners.c.SocketApi
    case "c/UseAfterFree"                         => io.joern.scanners.c.UseAfterFree
    case "ghidra/DangerousFunctions"              => io.joern.scanners.ghidra.DangerousFunctions
    case "ghidra/UserInputIntoDangerousFunctions" => io.joern.scanners.ghidra.UserInputIntoDangerousFunctions
    case "java/CertificateChecks"                 => io.joern.scanners.java.CertificateChecks
    case "java/CrossSiteScripting"                => io.joern.scanners.java.CrossSiteScripting
    case "java/CryptographyMisuse"                => io.joern.scanners.java.CryptographyMisuse
    case "java/DangerousFunctions"                => io.joern.scanners.java.DangerousFunctions
    case "java/SQLInjection"                      => io.joern.scanners.java.SQLInjection
    case "java/SpringExpressionLanguageInjection" => io.joern.scanners.java.SpringExpressionLanguageInjection
    case "kotlin/NetworkCommunication"            => io.joern.scanners.kotlin.NetworkCommunication
    case "kotlin/NetworkProtocols"                => io.joern.scanners.kotlin.NetworkProtocols
    case "kotlin/PathTraversals"                  => io.joern.scanners.kotlin.PathTraversals
    case "php/MagicHash"                          => io.joern.scanners.php.MagicHash
    case "php/PhpJoern"                           => io.joern.scanners.php.PhpJoern
    case "php/SQLInjection"                       => io.joern.scanners.php.SQLInjection
    case "php/ShellExec"                          => io.joern.scanners.php.ShellExec
    case "php/TwigTemplateInjection"              => io.joern.scanners.php.TwigTemplateInjection
    case other => throw new IllegalArgumentException(s"unknown querydb scanner $other")
  }

  private val allowedEmptyQueries = Set("too-long", "vuln-prng-android-v16_18")

  def verify(scannerId: String, cpg: Cpg): Unit = {
    verifyCanonicalJsonVector()
    val defaults = schemaDefaults()
    verifyCanonicalConfigVector(defaults)
    val scanner = scannerConfig(scannerId)
    require(scanner.queries == scanner.queries.sorted, s"$scannerId queries not sorted")
    val fixtureHashes = scanner.fixtureFiles.sortBy(identity).map { relativePath =>
      ujson.Obj("path" -> ujson.Str(relativePath), "sha256" -> ujson.Str(sha256Hex(fixtureText(relativePath))))
    }
    val bundle           = bundleFor(scannerId)
    val queries          = QueryUtil.allQueries(bundle, new QDBArgumentProvider(3)).sortBy(_.name)
    val actualQueryNames = queries.map(_.name)
    require(
      actualQueryNames == scanner.queries,
      s"$scannerId query names $actualQueryNames differ from config ${scanner.queries}"
    )
    val queryEntries = queries.map { query =>
      val evidenceNodes = try {
        query.traversal(cpg).toList
      } catch {
        case error: Throwable =>
          throw new AssertionError(s"$scannerId query ${query.name} threw: ${error.getMessage}", error)
      }
      val evidence = evidenceNodes
        .map(node => normalizeEvidenceNode(node, defaults))
        .sortBy(canonicalJson)
      val queryRecord = ujson.Obj("name" -> ujson.Str(query.name), "evidence" -> ujson.Arr.from(evidence))
      if (!allowedEmptyQueries.contains(query.name)) {
        require(evidence.nonEmpty, s"$scannerId query ${query.name} has empty evidence")
      }
      queryRecord
    }
    val actual = ujson.Obj(
      "version"  -> ujson.Num(1),
      "scanner"  -> ujson.Str(scanner.id),
      "language" -> ujson.Str(scanner.language),
      "fixtures" -> ujson.Arr.from(fixtureHashes),
      "queries"  -> ujson.Arr.from(queryEntries)
    )
    val expectedPath = oracleDirectory().resolve(scanner.expected)
    if (sys.env.get("UPDATE_QUERYDB_ORACLE").contains("1")) {
      Files.createDirectories(expectedPath.getParent)
      Files.writeString(expectedPath, ujson.write(actual, indent = 2) + "\n", StandardCharsets.UTF_8)
    }
    require(Files.exists(expectedPath), s"missing querydb expected ${scanner.expected}")
    val committed = ujson.read(Files.readString(expectedPath, StandardCharsets.UTF_8))
    require(canonicalJson(committed) == canonicalJson(actual), s"querydb expected drift for $scannerId")
  }

  private def sortedUnique(values: List[String]): List[String] = values.distinct.sorted

  private def traversalActual(caseEntry: ujson.Value, cpg: Cpg): List[String] = {
    val operation = caseEntry("operation").str
    val arguments = caseEntry("arguments").obj
    operation match {
      case "method_regex_call_codes" =>
        sortedUnique(cpg.method(arguments("pattern").str).callIn.code.l)
      case "method_regex_enclosing_method_names" =>
        sortedUnique(cpg.method(arguments("pattern").str).callIn.method.name.l)
      case "call_argument_codes" =>
        sortedUnique(
          cpg.call.nameExact(arguments("callName").str).argument(arguments("argumentIndex").num.toInt).code.l
        )
      case "call_argument_non_literal_calls" =>
        sortedUnique(
          cpg
            .method(arguments("methodRegex").str)
            .callIn
            .whereNot(_.argument.order(arguments("argumentIndex").num.toInt).isLiteral)
            .code
            .l
        )
      case "method_internal_parameter_threshold" =>
        sortedUnique(
          cpg.method.internal
            .nameNot("<global>")
            .filter(_.parameter.size > arguments("minParameters").num.toInt)
            .name
            .l
        )
      case "method_return_eval_type" =>
        sortedUnique(
          cpg.method.internal
            .nameNot("<global>")
            .filter(_.methodReturn.evalTypeExact(arguments("typeName").str).nonEmpty)
            .name
            .l
        )
      case "cfg_next_codes" =>
        sortedUnique(cpg.method.nameExact(arguments("methodName").str).cfgFirst.cfgNext.code.l)
      case "reachable_by_call_codes" =>
        val source =
          cpg.call.nameExact(arguments("sourceCallName").str).argument(arguments("sourceArgumentIndex").num.toInt)
        val sink = cpg.call.nameExact(arguments("sinkCallName").str).argument(arguments("sinkArgumentIndex").num.toInt)
        sortedUnique(sink.reachableBy(source).code.l)
      case other => throw new IllegalArgumentException(s"unknown traversal operation $other")
    }
  }

  private def verifyTraversalSelection(selected: ujson.Value => Boolean, cpg: Cpg): Unit = {
    verifyCanonicalJsonVector()
    verifyCanonicalConfigVector(schemaDefaults())
    val traversal      = traversalJson()
    val fixturePath    = traversal("fixture")("path").str
    val expectedDigest = traversal("fixture")("sha256").str
    require(
      sha256Hex(fixtureText(fixturePath)) == expectedDigest,
      s"traversal fixture digest mismatch for $fixturePath"
    )
    val cases = traversal("cases").arr.toList
    require(
      cases.map(entry => entry("id").str) == cases.map(entry => entry("id").str).sorted,
      "traversal case IDs not sorted"
    )
    val matchingCases = cases.filter(selected)
    require(matchingCases.nonEmpty, "traversal case selection matched nothing")
    val mismatches = matchingCases.flatMap { caseEntry =>
      val caseId   = caseEntry("id").str
      val actual   = traversalActual(caseEntry, cpg)
      val expected = caseEntry("expected").arr.map(value => value.str).toList
      if (actual == expected) None else Some(s"$caseId expected=$expected actual=$actual")
    }
    require(mismatches.isEmpty, s"traversal expectation mismatch: ${mismatches.mkString("; ")}")
  }

  def verifyTraversal(cpg: Cpg): Unit =
    verifyTraversalSelection(_ => true, cpg)

  def verifyTraversalCase(caseId: String, cpg: Cpg): Unit =
    verifyTraversalSelection(entry => entry("id").str == caseId, cpg)

  def traversalCaseIds(): List[String] =
    traversalJson()("cases").arr.map(value => value("id").str).toList

  def traversalFixture(): (String, String) = {
    val traversal    = traversalJson()
    val relativePath = traversal("fixture")("path").str
    relativePath -> fixtureText(relativePath)
  }
}
