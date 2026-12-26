package io.joern.x2cpg.guardrails

import io.joern.x2cpg.testfixtures.TestCpg
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.codepropertygraph.generated.nodes.{Call, CallRepr, Method, StoredNode}
import io.shiftleft.semanticcpg.language.*
import io.shiftleft.semanticcpg.language.{ICallResolver, NoResolve}

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import java.security.MessageDigest
import scala.util.control.NonFatal

object BehaviorSnapshotSupport {

  final case class Fixture(
    id: String,
    frontend: String,
    language: String,
    sourceFile: String,
    dataflow: Boolean,
    snapshotPath: String
  )

  final case class ProjectFile(path: String, content: String)
  final case class ProjectOptions(ignoredPaths: List[String])
  final case class ProjectErrorInput(path: String, content: String, expectedOutcome: String)
  final case class ProjectSemantics(regex: String)
  final case class Project(
    id: String,
    frontend: String,
    language: String,
    files: List[ProjectFile],
    options: ProjectOptions,
    errorInput: ProjectErrorInput,
    semantics: ProjectSemantics
  )

  final case class SemanticsObservation(
    defaultFlows: List[List[String]],
    directFlows: List[List[String]],
    flows: List[List[String]],
    regex: String
  )
  final case class ErrorInputObservation(
    path: String,
    outcome: String,
    nodeCounts: Option[ujson.Obj],
    edgeCounts: Option[ujson.Obj]
  )
  final case class ProjectObservations(
    flows: List[List[String]],
    reachableBy: List[String],
    semantics: SemanticsObservation,
    errorInput: ErrorInputObservation
  )

  private final case class NodeInfo(label: String, properties: ujson.Obj, key: String)

  private def readJson(path: Path): ujson.Value =
    ujson.read(Files.readString(path, StandardCharsets.UTF_8))

  private def config(root: Path): ujson.Value =
    readJson(root.resolve("guardrails/contracts/behavior/config.json"))

  def fixtures(root: Path): List[Fixture] = {
    config(root)("fixtures").arr.map { value =>
      Fixture(
        value("id").str,
        value("frontend").str,
        value("language").str,
        value("sourceFile").str,
        value("dataflow").bool,
        value("snapshot").str
      )
    }.toList
  }

  def fixture(root: Path, id: String): Fixture =
    fixtures(root).find(_.id == id).getOrElse(throw new IllegalArgumentException(s"missing behavior fixture $id"))

  private val pinnedSemanticsRegex = ".*[Ss][Aa][Nn][Ii][Tt][Ii][Zz][Ee].*"

  private def hasExactKeys(value: ujson.Value, expected: List[String]): Boolean =
    value match {
      case obj: ujson.Obj => obj.value.keys.toList == expected
      case _              => false
    }

  private def arrayItems(value: ujson.Value, message: String): List[ujson.Value] =
    value match {
      case array: ujson.Arr => array.value.toList
      case _                => throw new IllegalArgumentException(message)
    }

  private def stringField(value: ujson.Value, key: String, message: String): String =
    value match {
      case obj: ujson.Obj =>
        obj.value.get(key) match {
          case Some(text: ujson.Str) => text.value
          case _                     => throw new IllegalArgumentException(message)
        }
      case _ => throw new IllegalArgumentException(message)
    }

  private def stringItems(value: ujson.Value, message: String): List[String] =
    arrayItems(value, message).map {
      case text: ujson.Str => text.value
      case _               => throw new IllegalArgumentException(message)
    }

  private def isSafeRelativePath(value: String): Boolean =
    value.nonEmpty && !value.contains('\\') && !value.startsWith("/") && !value.matches("^[A-Za-z]:.*") &&
      !value.split("/", -1).exists(segment => segment.isEmpty || segment == "." || segment == "..")

  private def validateProjectManifest(id: String, manifest: ujson.Value): Unit = {
    val manifestInvalid = s"behavior project $id manifest invalid"
    val versionValid    =
      manifest match {
        case obj: ujson.Obj =>
          obj.value.get("version") match {
            case Some(number: ujson.Num) => number.value == 1.0
            case _                       => false
          }
        case _ => false
      }
    require(
      hasExactKeys(manifest, List("errorInput", "files", "options", "semantics", "version")) && versionValid,
      manifestInvalid
    )
    val filesInvalid = s"behavior project $id files invalid"
    val files        = arrayItems(manifest("files"), filesInvalid)
    require(files.length >= 4, filesInvalid)
    val paths = files.map { item =>
      require(hasExactKeys(item, List("content", "path")), filesInvalid)
      val filePath    = stringField(item, "path", filesInvalid)
      val fileContent = stringField(item, "content", filesInvalid)
      require(isSafeRelativePath(filePath), s"behavior project $id path invalid")
      require(fileContent.nonEmpty && !fileContent.contains('\u0000'), filesInvalid)
      filePath
    }
    require(paths == paths.sorted && paths.distinct.length == paths.length, filesInvalid)
    val optionsInvalid = s"behavior project $id options invalid"
    val options        = manifest("options")
    require(hasExactKeys(options, List("ignoredPaths")), optionsInvalid)
    val ignoredPaths = stringItems(options("ignoredPaths"), optionsInvalid)
    require(
      ignoredPaths.nonEmpty && ignoredPaths == ignoredPaths.sorted &&
        ignoredPaths.distinct.length == ignoredPaths.length &&
        ignoredPaths.forall(prefix => prefix.endsWith("/") && isSafeRelativePath(prefix.stripSuffix("/"))) && paths
          .exists(filePath => ignoredPaths.exists(filePath.startsWith)),
      optionsInvalid
    )
    val errorInvalid = s"behavior project $id errorInput invalid"
    val errorInput   = manifest("errorInput")
    require(hasExactKeys(errorInput, List("content", "expectedOutcome", "path")), errorInvalid)
    val errorContent = stringField(errorInput, "content", errorInvalid)
    val errorOutcome = stringField(errorInput, "expectedOutcome", errorInvalid)
    val errorPath    = stringField(errorInput, "path", errorInvalid)
    require(
      errorContent.trim.nonEmpty && !errorContent.contains('\u0000') && isSafeRelativePath(errorPath) &&
        !paths.contains(errorPath) && (errorOutcome == "cpg" || errorOutcome == "rejected"),
      errorInvalid
    )
    val semanticsInvalid = s"behavior project $id semantics invalid"
    val semanticsValid   =
      manifest("semantics") match {
        case array: ujson.Arr if array.value.length == 1 =>
          val semantic = array.value.head
          hasExactKeys(semantic, List("regex")) &&
          (semantic match {
            case obj: ujson.Obj =>
              obj.value.get("regex") match {
                case Some(text: ujson.Str) => text.value == pinnedSemanticsRegex
                case _                     => false
              }
            case _ => false
          })
        case _ => false
      }
    require(semanticsValid, semanticsInvalid)
  }

  def project(id: String): Project = {
    val rootValue  = GuardrailRepoRoot.resolve()
    val fixtureVal = fixture(rootValue, id)
    val manifest   = readJson(rootValue.resolve(fixtureVal.sourceFile))
    validateProjectManifest(id, manifest)
    val files = manifest("files").arr.map { file =>
      ProjectFile(file("path").str, file("content").str)
    }.toList
    val ignoredPaths = manifest("options")("ignoredPaths").arr.map(_.str).toList
    val errorInput   = manifest("errorInput")
    val semantics    = manifest("semantics").arr.head
    Project(
      id,
      fixtureVal.frontend,
      fixtureVal.language,
      files,
      ProjectOptions(ignoredPaths),
      ProjectErrorInput(errorInput("path").str, errorInput("content").str, errorInput("expectedOutcome").str),
      ProjectSemantics(semantics("regex").str)
    )
  }

  def source(id: String): String = project(id).files.head.content

  def withProjectFiles[T <: TestCpg](cpg: T, projectValue: Project): T = {
    projectValue.files.foreach(file => cpg.moreCode(file.content, file.path))
    cpg
  }

  private def escapeRegex(value: String): String =
    value.flatMap {
      case character if ".^$*+?()[]{}|\\".contains(character) => s"\\$character"
      case character                                          => character.toString
    }

  def ignoredFilesRegex(projectValue: Project): String =
    projectValue.options.ignoredPaths
      .map { prefix =>
        val segments = prefix.stripSuffix("/").split("/").toList.map(escapeRegex)
        "(^|.*[/\\\\])" + segments.mkString("[/\\\\]") + "[/\\\\].*"
      }
      .mkString("|")

  private def sortedCounts(counts: Iterable[String]): ujson.Obj = {
    val values = counts.groupBy(identity).view.mapValues(_.size).toSeq.sortBy(_._1)
    ujson.Obj.from(values.map { case (label, count) => label -> ujson.Num(count.toDouble) })
  }

  private def sortedCountMap(counts: Iterable[String]): ujson.Obj =
    sortedCounts(counts)

  private def unicodeEscape(code: Int): String = {
    val hex = Integer.toHexString(code)
    "\\u" + ("0" * (4 - hex.length)) + hex
  }

  private def canonicalString(value: String): String = {
    val builder = new StringBuilder
    builder.append('"')
    for (index <- 0 until value.length) {
      val charValue = value.charAt(index)
      val code      = charValue.toInt
      if (charValue == '"') builder.append("\\\"")
      else if (charValue == '\\') builder.append("\\\\")
      else if (code < 0x20 || code >= 0x7f) builder.append(unicodeEscape(code))
      else builder.append(charValue)
    }
    builder.append('"')
    builder.result()
  }

  def canonicalJson(value: ujson.Value): String = value match {
    case ujson.Null             => "null"
    case ujson.Str(stringValue) => canonicalString(stringValue)
    case value: ujson.Bool      => if (value.value) "true" else "false"
    case value: ujson.Num       =>
      val number = value.value
      require(number.isWhole, s"canonical JSON requires integer number, got $number")
      require(
        number >= -9007199254740991.0 && number <= 9007199254740991.0,
        s"canonical JSON integer out of safe range: $number"
      )
      number.toLong.toString
    case value: ujson.Arr => value.value.map(canonicalJson).mkString("[", ",", "]")
    case value: ujson.Obj =>
      val entries = value.value.keys.toList.sorted.map { key =>
        s"${canonicalString(key)}:${canonicalJson(value.value(key))}"
      }
      entries.mkString("{", ",", "}")
    case null => throw new IllegalArgumentException("unsupported canonical JSON value: null")
  }

  private def verifyCanonicalVector(): Unit = {
    val vector   = ujson.Obj("b" -> ujson.Str("é\n\"\\\u0001"), "a" -> ujson.Bool(true))
    val expected = "{\"a\":true,\"b\":\"\\u00e9\\u000a\\\"\\\\\\u0001\"}"
    val actual   = canonicalJson(vector)
    require(actual == expected, s"canonical JSON vector mismatch: expected=$expected actual=$actual")
  }

  private def sha256Hex(value: String): String = {
    val digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))
    digest.map(byteValue => f"${byteValue & 0xff}%02x").mkString
  }

  private val forbiddenSnapshotValuePatterns: List[scala.util.matching.Regex] = List(
    """(?:^|[\s"'(=,:;])[A-Za-z]:[\\/]""".r,
    """(?:^|[\s"'(=,:;])/(?:Users|home|tmp|var/folders)/""".r,
    """(?i)(?:^|[\\/])users[\\/]""".r,
    """rustc_fingerprint""".r,
    """rustc \d+\.\d+\.\d+""".r,
    """x86_64-pc-windows-msvc""".r,
    """target[\\/]\.rustc_info\.json""".r
  )

  private def basename(value: String): String = {
    val parts = value.replace('\\', '/').split('/').filter(_.nonEmpty)
    if (parts.isEmpty) "/" else parts.last
  }

  private def normalizeManifestPaths(value: String, projectPaths: List[String]): String =
    projectPaths.sortBy(path => (-path.length, path)).foldLeft(value) { (current, path) =>
      current.replace(path.replace('/', '\\'), path)
    }

  private def normalizeString(
    label: String,
    propertyName: String,
    value: String,
    projectPaths: List[String]
  ): String = {
    val normalizedLf   = value.replace("\r\n", "\n").replace("\r", "\n")
    val isPathProperty =
      (label == "FILE" && propertyName == "NAME") || propertyName == "FILENAME" || (label == "CONFIG_FILE" && propertyName == "NAME")
    val normalized =
      if (isPathProperty) {
        val posix   = normalizedLf.replace('\\', '/')
        val matched = projectPaths
          .filter(path => posix == path || posix.endsWith("/" + path))
          .sortBy(path => -path.length)
          .headOption
        matched.getOrElse(basename(normalizedLf))
      } else normalizedLf
    val withManifestPaths = normalizeManifestPaths(normalized, projectPaths)
    forbiddenSnapshotValuePatterns.foreach { pattern =>
      require(
        pattern.findFirstIn(withManifestPaths).isEmpty,
        s"snapshot property $label.$propertyName contains forbidden absolute path or host/toolchain data"
      )
    }
    withManifestPaths
  }

  private def normalizeInteger(value: Long): ujson.Num = {
    require(
      value >= -9007199254740991L && value <= 9007199254740991L,
      s"integer outside safe canonical JSON range: $value"
    )
    ujson.Num(value.toDouble)
  }

  private def normalizeValue(label: String, propertyName: String, value: Any, projectPaths: List[String]): ujson.Value =
    value match {
      case None                            => ujson.Null
      case Some(inner)                     => normalizeValue(label, propertyName, inner, projectPaths)
      case booleanValue: Boolean           => ujson.Bool(booleanValue)
      case intValue: Int                   => normalizeInteger(intValue.toLong)
      case longValue: Long                 => normalizeInteger(longValue)
      case shortValue: Short               => normalizeInteger(shortValue.toLong)
      case byteValue: Byte                 => normalizeInteger(byteValue.toLong)
      case value: java.lang.Boolean        => ujson.Bool(value.booleanValue)
      case value: java.lang.Integer        => normalizeInteger(value.longValue)
      case value: java.lang.Long           => normalizeInteger(value.longValue)
      case stringValue: String             => ujson.Str(normalizeString(label, propertyName, stringValue, projectPaths))
      case values: scala.collection.Set[?] =>
        val sortedValues =
          values.toList.map(item => normalizeValue(label, propertyName, item, projectPaths)).sortBy(canonicalJson)
        ujson.Arr.from(sortedValues)
      case values: scala.collection.Seq[?] =>
        ujson.Arr.from(values.map(item => normalizeValue(label, propertyName, item, projectPaths)))
      case values: Array[?] =>
        ujson.Arr.from(values.toList.map(item => normalizeValue(label, propertyName, item, projectPaths)))
      case other => throw new IllegalArgumentException(s"unsupported property value for $label.$propertyName: $other")
    }

  private def isSchemaDefault(
    defaults: collection.Map[String, ujson.Value],
    propertyName: String,
    value: ujson.Value
  ): Boolean =
    defaults.get(propertyName).contains(value)

  private def verifyDefaultRejection(defaults: collection.Map[String, ujson.Value]): Unit = {
    require(defaults.contains("NAME"), "schema propertyDefaults missing NAME")
    val defaultValue = defaults("NAME")
    require(isSchemaDefault(defaults, "NAME", defaultValue), "schema default detection failed for NAME")
    require(
      !isSchemaDefault(defaults, "NAME", ujson.Str("__not_a_default__")),
      "schema default detection false positive"
    )
  }

  private def normalizeProperties(
    node: StoredNode,
    defaults: collection.Map[String, ujson.Value],
    projectPaths: List[String]
  ): ujson.Obj = {
    val label   = node.label
    val entries = node.properties.toList
      .filterNot { case (propertyName, value) =>
        (label == "META_DATA" && (propertyName == "HASH" || propertyName == "ROOT")) || value == null || value == None
      }
      .sortBy(_._1)
      .map { case (propertyName, value) =>
        val normalized = normalizeValue(label, propertyName, value, projectPaths)
        require(
          !isSchemaDefault(defaults, propertyName, normalized),
          s"node property $propertyName equals schema default for label $label"
        )
        propertyName -> normalized
      }
    ujson.Obj.from(entries)
  }

  private def normalizedNodeRecord(
    node: StoredNode,
    defaults: collection.Map[String, ujson.Value],
    projectPaths: List[String]
  ): (String, ujson.Obj, ujson.Obj) = {
    val label      = node.label
    val properties = normalizeProperties(node, defaults, projectPaths)
    val payload    = ujson.Obj("label" -> ujson.Str(label), "properties" -> properties)
    val payloadKey = canonicalJson(payload)
    val record     =
      ujson.Obj("key" -> ujson.Str(sha256Hex(payloadKey)), "label" -> ujson.Str(label), "properties" -> properties)
    (payloadKey, record, properties)
  }

  private def normalizeEdgeProperty(value: Any): ujson.Value = value match {
    case stringValue: String   => ujson.Str(stringValue.replace("\r\n", "\n").replace("\r", "\n"))
    case intValue: Int         => normalizeInteger(intValue.toLong)
    case longValue: Long       => normalizeInteger(longValue)
    case booleanValue: Boolean => ujson.Bool(booleanValue)
    case other                 => throw new IllegalArgumentException(s"unsupported edge property value: $other")
  }

  private def edgeEndpointPairs(schema: ujson.Value): Map[String, Set[(String, String)]] = {
    schema match {
      case obj: ujson.Obj if obj.value.contains("edgeEndpoints") => ()
      case _ => throw new IllegalArgumentException("missing edge endpoint metadata")
    }
    schema("edgeEndpoints")("edges").obj.map { case (label, metadata) =>
      label -> metadata("pairs").arr.map(pair => pair("source").str -> pair("target").str).toSet
    }.toMap
  }

  private def endpointAllowed(
    allowed: Map[String, Set[(String, String)]],
    label: String,
    source: String,
    target: String
  ): Boolean =
    allowed.get(label).exists(_.contains((source, target)))

  private def verifyEndpointRejection(allowed: Map[String, Set[(String, String)]]): Unit = {
    require(allowed.nonEmpty, "edge endpoint metadata is empty")
    val (edgeLabel, pairs) =
      allowed.toSeq
        .sortBy(_._1)
        .headOption
        .getOrElse(throw new IllegalArgumentException("edge endpoint metadata is empty"))
    val (source, target) =
      pairs.toSeq.sorted.headOption
        .getOrElse(throw new IllegalArgumentException("edge endpoint metadata has no allowed pairs"))
    require(endpointAllowed(allowed, edgeLabel, source, target), "endpoint acceptance self-check failed")
    require(!endpointAllowed(allowed, edgeLabel, source, "__NOT_A_NODE__"), "endpoint rejection self-check failed")
  }

  private def verifyAllowedEdges(
    edges: List[ujson.Obj],
    labelByKey: Map[String, String],
    allowed: Map[String, Set[(String, String)]]
  ): Unit = {
    val disallowed = edges
      .flatMap { edge =>
        val label       = edge("label").str
        val sourceKey   = edge("src").str
        val targetKey   = edge("dst").str
        val sourceLabel = labelByKey(sourceKey)
        val targetLabel = labelByKey(targetKey)
        require(allowed.contains(label), s"missing edge endpoint metadata for $label")
        if (endpointAllowed(allowed, label, sourceLabel, targetLabel)) None
        else Some(s"$label $sourceLabel->$targetLabel")
      }
      .distinct
      .sorted
    require(disallowed.isEmpty, s"snapshot edge endpoint not allowed: ${disallowed.mkString(", ")}")
  }

  private def queryFiles(nodeRecords: List[ujson.Obj]): List[String] =
    nodeRecords
      .filter(record => record("label").str == "FILE")
      .flatMap(record => record("properties").obj.get("NAME").collect { case ujson.Str(value) => value })
      .filter(_.nonEmpty)
      .distinct
      .sorted

  private def queryOverlays(nodeRecords: List[ujson.Obj]): List[String] =
    nodeRecords
      .filter(record => record("label").str == "META_DATA")
      .flatMap(record =>
        record("properties").obj
          .get("OVERLAYS")
          .collect { case ujson.Arr(values) => values.collect { case ujson.Str(value) => value } }
          .getOrElse(Nil)
      )
      .filter(_.nonEmpty)
      .distinct
      .sorted

  private def queryTypeNames(nodeRecords: List[ujson.Obj]): List[String] =
    nodeRecords
      .flatMap(record => record("properties").obj.get("TYPE_FULL_NAME").collect { case ujson.Str(value) => value })
      .filter(_.nonEmpty)
      .distinct
      .sorted

  private def propertyOrNull(properties: ujson.Obj, name: String): ujson.Value =
    properties.value.getOrElse(name, ujson.Null)

  private def sourceLocations(nodeRecords: List[ujson.Obj]): List[ujson.Obj] = {
    val locationNames =
      List("LINE_NUMBER", "COLUMN_NUMBER", "LINE_NUMBER_END", "COLUMN_NUMBER_END", "OFFSET", "OFFSET_END")
    val records = nodeRecords
      .filter(record => locationNames.exists(name => record("properties").obj.contains(name)))
      .map { record =>
        ujson.Obj(
          "code"         -> propertyOrNull(record("properties").obj, "CODE"),
          "column"       -> propertyOrNull(record("properties").obj, "COLUMN_NUMBER"),
          "columnEnd"    -> propertyOrNull(record("properties").obj, "COLUMN_NUMBER_END"),
          "label"        -> record("label"),
          "line"         -> propertyOrNull(record("properties").obj, "LINE_NUMBER"),
          "lineEnd"      -> propertyOrNull(record("properties").obj, "LINE_NUMBER_END"),
          "offset"       -> propertyOrNull(record("properties").obj, "OFFSET"),
          "offsetEnd"    -> propertyOrNull(record("properties").obj, "OFFSET_END"),
          "order"        -> propertyOrNull(record("properties").obj, "ORDER"),
          "typeFullName" -> propertyOrNull(record("properties").obj, "TYPE_FULL_NAME")
        )
      }
    records.sortBy(canonicalJson)
  }

  private def edgeProjection(edgeRecords: List[ujson.Obj], label: String, withProperty: Boolean): List[ujson.Obj] = {
    val records = edgeRecords
      .filter(record => record("label").str == label)
      .flatMap { record =>
        if (withProperty) {
          record.value.get("property").filter(_ != ujson.Null).map { propertyValue =>
            ujson.Obj("dst" -> record("dst"), "property" -> propertyValue, "src" -> record("src"))
          }
        } else Some(ujson.Obj("dst" -> record("dst"), "src" -> record("src")))
      }
    records.sortBy(canonicalJson)
  }

  private final class PinnedCallResolver(cpg: Cpg) extends ICallResolver {
    private lazy val methodsByFullName: Map[String, List[Method]] = cpg.method.l.groupBy(_.fullName)

    override def triggerCallsiteResolution(callsite: CallRepr): Unit = ()

    override def triggerMethodCallsiteResolution(method: Method): Unit = ()

    override def getResolvedCalledMethods(callsite: CallRepr): Iterable[Method] =
      callsite match {
        case call: Call => methodsByFullName.getOrElse(call.methodFullName, Nil)
        case _          => Nil
      }

    override def getResolvedMethodCallsites(method: Method): Iterable[CallRepr] =
      cpg.call.filter(_.methodFullName == method.fullName).l

    override def getUnresolvedMethodFullNamesInternal(callsite: CallRepr): Iterable[String] =
      callsite match {
        case call: Call =>
          val fullName = call.methodFullName
          if (fullName.isEmpty || fullName == "<empty>" || methodsByFullName.contains(fullName)) Nil
          else List(fullName)
        case _ => Nil
      }
  }

  private def stringArray(values: Iterable[String]): ujson.Arr =
    ujson.Arr.from(values.toList.filter(_.nonEmpty).distinct.sorted.map(ujson.Str(_)))

  private def propertyStringOrNull(properties: ujson.Obj, name: String): ujson.Value =
    properties.value.get(name).collect { case ujson.Str(value) => ujson.Str(value) }.getOrElse(ujson.Null)

  private def resolvedCalls(
    cpg: Cpg,
    callNodes: List[Call],
    nodeInfoById: Map[Long, NodeInfo],
    projectPaths: List[String]
  ): List[ujson.Obj] = {
    val resolver = new PinnedCallResolver(cpg)
    val records  = callNodes.map { call =>
      val properties     = nodeInfoById(call.id()).properties
      val noResolveNames =
        call.callee(NoResolve).l.map(method => normalizeManifestPaths(method.fullName, projectPaths))
      val resolverNames = call.callee(resolver).l.map(method => normalizeManifestPaths(method.fullName, projectPaths))
      val unresolved    =
        resolver.getUnresolvedMethodFullNames(call).toList.map(name => normalizeManifestPaths(name, projectPaths))
      ujson.Obj(
        "calleesNoResolve"    -> stringArray(noResolveNames),
        "calleesResolver"     -> stringArray(resolverNames),
        "code"                -> propertyStringOrNull(properties, "CODE"),
        "methodFullName"      -> propertyStringOrNull(properties, "METHOD_FULL_NAME"),
        "name"                -> propertyStringOrNull(properties, "NAME"),
        "unresolvedFullNames" -> stringArray(unresolved)
      )
    }
    records.sortBy(canonicalJson)
  }

  private def normalizeFlows(flows: List[List[String]]): List[List[String]] =
    flows.map(_.toList).distinct.sortBy(_.mkString("\u0000"))

  private def flowArray(flows: List[List[String]]): ujson.Arr =
    ujson.Arr.from(flows.map(flow => ujson.Arr.from(flow.map(ujson.Str(_)))))

  private def validateSemantics(
    observation: SemanticsObservation,
    manifestRegex: String,
    dataflowFlows: List[List[String]]
  ): ujson.Obj = {
    val defaultFlows = normalizeFlows(observation.defaultFlows)
    val customFlows  = normalizeFlows(observation.flows)
    val directFlows  = normalizeFlows(observation.directFlows)
    require(observation.regex == manifestRegex, "semantics observation regex must equal manifest regex")
    require(defaultFlows.nonEmpty, "default sanitized semantics flows must be non-empty")
    require(
      defaultFlows.forall(flow => flow.exists(_.toLowerCase.contains("sanitize"))),
      "default semantics flows must include sanitize step"
    )
    require(
      customFlows.forall(flow => !flow.exists(_.toLowerCase.contains("sanitize"))),
      "custom semantics flows must exclude sanitize step"
    )
    require(
      customFlows.length < defaultFlows.length && customFlows.forall(defaultFlows.contains),
      "custom semantics flows must be a strict subset of default flows"
    )
    require(directFlows.nonEmpty, "direct semantics flows must be non-empty")
    require(directFlows == dataflowFlows, "direct semantics flows must equal dataflowFlows")
    ujson.Obj(
      "defaultFlows" -> flowArray(defaultFlows),
      "directFlows"  -> flowArray(directFlows),
      "flows"        -> flowArray(customFlows),
      "regex"        -> ujson.Str(observation.regex)
    )
  }

  private def errorInputRecord(projectValue: Project, observation: ErrorInputObservation): ujson.Obj = {
    require(observation.path == projectValue.errorInput.path, "error input observation path must equal manifest path")
    require(
      observation.outcome == projectValue.errorInput.expectedOutcome,
      "error input outcome must equal manifest expectedOutcome"
    )
    val nodeCounts = observation.outcome match {
      case "cpg" =>
        require(
          observation.nodeCounts.nonEmpty && observation.edgeCounts.nonEmpty,
          "cpg error input observation missing counts"
        )
        observation.nodeCounts.getOrElse(ujson.Obj())
      case "rejected" =>
        require(
          observation.nodeCounts.isEmpty && observation.edgeCounts.isEmpty,
          "rejected error input observation must not have counts"
        )
        ujson.Null
      case other => throw new IllegalArgumentException(s"unsupported error input outcome $other")
    }
    val edgeCounts = observation.outcome match {
      case "cpg" => observation.edgeCounts.getOrElse(ujson.Obj())
      case _     => ujson.Null
    }
    ujson.Obj(
      "edgeCounts" -> edgeCounts,
      "nodeCounts" -> nodeCounts,
      "outcome"    -> ujson.Str(observation.outcome),
      "path"       -> ujson.Str(observation.path)
    )
  }

  private def internalException(error: Throwable): Boolean =
    error.isInstanceOf[NullPointerException] || error.isInstanceOf[ClassCastException] ||
      error.isInstanceOf[IndexOutOfBoundsException]

  def captureErrorInput(projectValue: Project, create: () => Cpg): ErrorInputObservation = {
    var created: Option[Cpg] = None
    try {
      val cpg = create()
      created = Some(cpg)
      val storedNodes = cpg.graph.allNodes.collect { case node: StoredNode => node }.toList
      val nodeCounts  = sortedCountMap(storedNodes.map(_.label))
      val edgeCounts  = sortedCountMap(cpg.graph.allEdges.map(_.label).toList)
      val observation = ErrorInputObservation(projectValue.errorInput.path, "cpg", Some(nodeCounts), Some(edgeCounts))
      require(
        observation.outcome == projectValue.errorInput.expectedOutcome,
        s"error input expected ${projectValue.errorInput.expectedOutcome} but produced cpg"
      )
      observation
    } catch {
      case error: AssertionError                       => throw error
      case NonFatal(error) if internalException(error) =>
        throw new AssertionError(s"error input failed with internal exception ${error.getClass.getSimpleName}", error)
      case NonFatal(error) =>
        require(
          projectValue.errorInput.expectedOutcome == "rejected",
          s"error input expected ${projectValue.errorInput.expectedOutcome} but was rejected by ${error.getClass.getSimpleName}"
        )
        ErrorInputObservation(projectValue.errorInput.path, "rejected", None, None)
    } finally {
      created.foreach(_.close())
    }
  }

  private def snapshot(
    fixtureValue: Fixture,
    projectValue: Project,
    cpg: Cpg,
    observations: ProjectObservations,
    defaults: collection.Map[String, ujson.Value],
    allowedEndpoints: Map[String, Set[(String, String)]]
  ): ujson.Value = {
    val projectPaths    = projectValue.files.map(_.path)
    val storedNodes     = cpg.graph.allNodes.collect { case node: StoredNode => node }.toList
    val normalizedNodes = storedNodes.map(node => normalizedNodeRecord(node, defaults, projectPaths))
    val sortedNodes     = normalizedNodes.sortBy(_._1)
    val nodeRecords     = sortedNodes.map(_._2)
    val nodeInfoById    = storedNodes
      .zip(normalizedNodes)
      .map { case (node, (_, record, properties)) =>
        node.id() -> NodeInfo(record("label").str, properties, record("key").str)
      }
      .toMap
    val labelByKey = nodeRecords.map { record =>
      record("key").str -> record("label").str
    }.toMap
    val edges = cpg.graph.allEdges
      .map { edge =>
        val property = edge.propertyMaybe match {
          case None        => ujson.Null
          case Some(value) => normalizeEdgeProperty(value)
        }
        ujson.Obj(
          "dst"      -> ujson.Str(nodeInfoById(edge.dst.id()).key),
          "label"    -> ujson.Str(edge.label),
          "property" -> property,
          "src"      -> ujson.Str(nodeInfoById(edge.src.id()).key)
        )
      }
      .map(record => record -> canonicalJson(record))
      .toList
      .sortBy(_._2)
      .map(_._1)
    verifyAllowedEdges(edges, labelByKey, allowedEndpoints)
    val nodeCounts      = sortedCounts(nodeRecords.map(record => record("label").str))
    val edgeCounts      = sortedCounts(edges.map(record => record("label").str))
    val methods         = cpg.method.fullName.l.filter(_.nonEmpty).map(normalizeManifestPaths(_, projectPaths)).sorted
    val calls           = cpg.call.name.l.filter(_.nonEmpty).sorted
    val identifiers     = cpg.identifier.name.l.filter(_.nonEmpty).sorted
    val literals        = cpg.literal.code.l.filter(_.nonEmpty).sorted
    val locals          = cpg.local.name.l.filter(_.nonEmpty).sorted
    val parameters      = cpg.parameter.name.l.filter(_.nonEmpty).sorted
    val typeDecls       = cpg.typeDecl.fullName.l.filter(_.nonEmpty).map(normalizeManifestPaths(_, projectPaths)).sorted
    val files           = queryFiles(nodeRecords)
    val ignoredPrefixes = projectValue.options.ignoredPaths
    require(
      files.forall(filePath => ignoredPrefixes.forall(prefix => !filePath.startsWith(prefix))),
      s"ignored project file leaked into snapshot for ${fixtureValue.id}"
    )
    val flows = normalizeFlows(observations.flows)
    if (fixtureValue.dataflow) require(flows.nonEmpty, s"${fixtureValue.id} dataflow fixture produced no flows")
    val callNodes   = storedNodes.collect { case call: Call => call }
    val observables = ujson.Obj(
      "cdg"          -> ujson.Arr.from(edgeProjection(edges, "CDG", withProperty = false)),
      "cfg"          -> ujson.Arr.from(edgeProjection(edges, "CFG", withProperty = false)),
      "dominate"     -> ujson.Arr.from(edgeProjection(edges, "DOMINATE", withProperty = false)),
      "pdg"          -> ujson.Arr.from(edgeProjection(edges, "REACHING_DEF", withProperty = true)),
      "postDominate" -> ujson.Arr.from(edgeProjection(edges, "POST_DOMINATE", withProperty = false)),
      "reachableBy"  -> ujson.Arr.from(
        observations.reachableBy
          .filter(_.nonEmpty)
          .map(normalizeManifestPaths(_, projectPaths))
          .distinct
          .sorted
          .map(ujson.Str(_))
      ),
      "resolvedCalls"   -> ujson.Arr.from(resolvedCalls(cpg, callNodes, nodeInfoById, projectPaths)),
      "semantics"       -> ujson.Arr(validateSemantics(observations.semantics, projectValue.semantics.regex, flows)),
      "sourceLocations" -> ujson.Arr.from(sourceLocations(nodeRecords))
    )
    ujson.Obj(
      "version"      -> 3,
      "id"           -> fixtureValue.id,
      "frontend"     -> fixtureValue.frontend,
      "language"     -> fixtureValue.language,
      "nodes"        -> ujson.Arr.from(nodeRecords),
      "edges"        -> ujson.Arr.from(edges),
      "nodeCounts"   -> nodeCounts,
      "edgeCounts"   -> edgeCounts,
      "queryResults" -> ujson.Obj(
        "calls"         -> calls,
        "files"         -> files,
        "identifiers"   -> identifiers,
        "literals"      -> literals,
        "locals"        -> locals,
        "methods"       -> methods,
        "overlays"      -> queryOverlays(nodeRecords),
        "parameters"    -> parameters,
        "typeDecls"     -> typeDecls,
        "typeFullNames" -> queryTypeNames(nodeRecords)
      ),
      "observables"   -> observables,
      "dataflowFlows" -> flowArray(flows),
      "errorInputs"   -> ujson.Arr(errorInputRecord(projectValue, observations.errorInput))
    )
  }

  private def requireFixtureShape(projectValue: Project, cpg: Cpg): Unit = {
    require(cpg.call.nameExact("sink").nonEmpty, s"${projectValue.id} missing sink call")
    require(cpg.identifier.nameExact("source").nonEmpty, s"${projectValue.id} missing source identifier")
    require(cpg.call.nameExact("sinkSanitized").nonEmpty, s"${projectValue.id} missing sinkSanitized call")
    require(cpg.method.name(projectValue.semantics.regex).nonEmpty, s"${projectValue.id} missing sanitizer method")
  }

  def verify(id: String, cpg: Cpg, observations: ProjectObservations): Unit = {
    verifyCanonicalVector()
    val rootValue = GuardrailRepoRoot.resolve()
    val schema    = readJson(rootValue.resolve("guardrails/contracts/cpg-schema.json"))
    val defaults  = schema("propertyDefaults").obj.toMap
    verifyDefaultRejection(defaults)
    val allowedEndpoints = edgeEndpointPairs(schema)
    verifyEndpointRejection(allowedEndpoints)
    val fixtureValue = fixture(rootValue, id)
    val projectValue = project(id)
    requireFixtureShape(projectValue, cpg)
    val actual       = snapshot(fixtureValue, projectValue, cpg, observations, defaults, allowedEndpoints)
    val snapshotPath = rootValue.resolve(fixtureValue.snapshotPath)
    if (sys.env.get("UPDATE_SNAPSHOTS").contains("1")) {
      Files.createDirectories(snapshotPath.getParent)
      Files.writeString(snapshotPath, ujson.write(actual, indent = 2) + "\n", StandardCharsets.UTF_8)
    }
    require(Files.exists(snapshotPath), s"missing behavior snapshot ${fixtureValue.snapshotPath}")
    val committed = ujson.read(Files.readString(snapshotPath, StandardCharsets.UTF_8))
    require(
      committed == actual,
      s"behavior snapshot drift for $id:\ncommitted=${ujson.write(committed)}\nactual=${ujson.write(actual)}"
    )
  }
}
