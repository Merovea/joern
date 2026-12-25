package io.joern.x2cpg.guardrails

import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.codepropertygraph.generated.nodes.StoredNode
import io.shiftleft.semanticcpg.language.*

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import java.security.MessageDigest

object BehaviorSnapshotSupport {

  final case class Fixture(
    id: String,
    frontend: String,
    language: String,
    sourceFile: String,
    dataflow: Boolean,
    snapshotPath: String
  )

  def fixtures(root: Path): List[Fixture] = {
    val config =
      ujson.read(Files.readString(root.resolve("guardrails/contracts/behavior/config.json"), StandardCharsets.UTF_8))
    config("fixtures").arr.map { value =>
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

  def source(id: String): String = {
    val rootValue = GuardrailRepoRoot.resolve()
    val value     = fixture(rootValue, id)
    Files.readString(rootValue.resolve(value.sourceFile), StandardCharsets.UTF_8)
  }

  private def sortedCounts(counts: Iterable[String]): ujson.Obj = {
    val values = counts.groupBy(identity).view.mapValues(_.size.toInt).toSeq.sortBy(_._1)
    ujson.Obj.from(values.map { case (label, count) => label -> ujson.Num(count.toDouble) })
  }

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

  private def normalizeString(label: String, propertyName: String, value: String): String = {
    val normalizedLf = value.replace("\r\n", "\n").replace("\r", "\n")
    val normalized   =
      if ((label == "FILE" && propertyName == "NAME") || propertyName == "FILENAME") {
        val parts = normalizedLf.replace('\\', '/').split('/').filter(_.nonEmpty)
        if (parts.isEmpty) "/" else parts.last
      } else if (label == "CONFIG_FILE" && propertyName == "NAME") normalizedLf.replace('\\', '/')
      else normalizedLf
    forbiddenSnapshotValuePatterns.foreach { pattern =>
      require(
        pattern.findFirstIn(normalized).isEmpty,
        s"snapshot property $label.$propertyName contains forbidden absolute path or host/toolchain data"
      )
    }
    normalized
  }

  private def normalizeInteger(value: Long): ujson.Num = {
    require(
      value >= -9007199254740991L && value <= 9007199254740991L,
      s"integer outside safe canonical JSON range: $value"
    )
    ujson.Num(value.toDouble)
  }

  private def normalizeValue(label: String, propertyName: String, value: Any): ujson.Value = value match {
    case None                            => ujson.Null
    case Some(inner)                     => normalizeValue(label, propertyName, inner)
    case booleanValue: Boolean           => ujson.Bool(booleanValue)
    case intValue: Int                   => normalizeInteger(intValue.toLong)
    case longValue: Long                 => normalizeInteger(longValue)
    case shortValue: Short               => normalizeInteger(shortValue.toLong)
    case byteValue: Byte                 => normalizeInteger(byteValue.toLong)
    case value: java.lang.Boolean        => ujson.Bool(value.booleanValue)
    case value: java.lang.Integer        => normalizeInteger(value.longValue)
    case value: java.lang.Long           => normalizeInteger(value.longValue)
    case stringValue: String             => ujson.Str(normalizeString(label, propertyName, stringValue))
    case values: scala.collection.Set[?] =>
      val sortedValues = values.toList.map(item => normalizeValue(label, propertyName, item)).sortBy(canonicalJson)
      ujson.Arr.from(sortedValues)
    case values: scala.collection.Seq[?] =>
      ujson.Arr.from(values.map(item => normalizeValue(label, propertyName, item)))
    case values: Array[?] =>
      ujson.Arr.from(values.toList.map(item => normalizeValue(label, propertyName, item)))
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

  private def normalizeProperties(node: StoredNode, defaults: collection.Map[String, ujson.Value]): ujson.Obj = {
    val label   = node.label
    val entries = node.properties.toList
      .filterNot { case (propertyName, value) =>
        (label == "META_DATA" && (propertyName == "HASH" || propertyName == "ROOT")) || value == null || value == None
      }
      .sortBy(_._1)
      .map { case (propertyName, value) =>
        val normalized = normalizeValue(label, propertyName, value)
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
    defaults: collection.Map[String, ujson.Value]
  ): (String, ujson.Obj) = {
    val label      = node.label
    val properties = normalizeProperties(node, defaults)
    val payload    = ujson.Obj("label" -> ujson.Str(label), "properties" -> properties)
    val payloadKey = canonicalJson(payload)
    val record     =
      ujson.Obj("key" -> ujson.Str(sha256Hex(payloadKey)), "label" -> ujson.Str(label), "properties" -> properties)
    payloadKey -> record
  }

  private def normalizeEdgeProperty(value: Any): ujson.Value = value match {
    case stringValue: String   => ujson.Str(stringValue.replace("\r\n", "\n").replace("\r", "\n"))
    case intValue: Int         => normalizeInteger(intValue.toLong)
    case longValue: Long       => normalizeInteger(longValue)
    case booleanValue: Boolean => ujson.Bool(booleanValue)
    case other                 => throw new IllegalArgumentException(s"unsupported edge property value: $other")
  }

  private def snapshot(
    fixture: Fixture,
    cpg: Cpg,
    dataflowFlows: List[List[String]],
    defaults: collection.Map[String, ujson.Value]
  ): ujson.Value = {
    val storedNodes     = cpg.graph.allNodes.collect { case node: StoredNode => node }.toList
    val normalizedNodes = storedNodes.map(node => normalizedNodeRecord(node, defaults)).sortBy(_._1)
    val nodeRecords     = normalizedNodes.map(_._2)
    val keyByNodeId     = storedNodes.map { node =>
      val record = normalizedNodeRecord(node, defaults)
      node.id() -> record._2("key").str
    }.toMap
    val edges = cpg.graph.allEdges
      .map { edge =>
        val property = edge.propertyMaybe match {
          case None        => ujson.Null
          case Some(value) => normalizeEdgeProperty(value)
        }
        val record = ujson.Obj(
          "dst"      -> ujson.Str(keyByNodeId(edge.dst.id())),
          "label"    -> ujson.Str(edge.label),
          "property" -> property,
          "src"      -> ujson.Str(keyByNodeId(edge.src.id()))
        )
        canonicalJson(record) -> record
      }
      .toList
      .sortBy(_._1)
      .map(_._2)
    val nodeCounts  = sortedCounts(nodeRecords.map(record => record("label").str))
    val edgeCounts  = sortedCounts(edges.map(record => record("label").str))
    val methods     = cpg.method.fullName.l.filter(_.nonEmpty).sorted
    val calls       = cpg.call.name.l.filter(_.nonEmpty).sorted
    val identifiers = cpg.identifier.name.l.filter(_.nonEmpty).sorted
    val literals    = cpg.literal.code.l.filter(_.nonEmpty).sorted
    val locals      = cpg.local.name.l.filter(_.nonEmpty).sorted
    val parameters  = cpg.parameter.name.l.filter(_.nonEmpty).sorted
    val typeDecls   = cpg.typeDecl.fullName.l.filter(_.nonEmpty).sorted
    val files       = cpg.file.name.l
      .map { name =>
        val parts = name.replace('\\', '/').split('/').filter(_.nonEmpty)
        if (parts.isEmpty) "/" else parts.last
      }
      .filter(_.nonEmpty)
      .distinct
      .sorted
    val flows =
      if (fixture.dataflow) dataflowFlows.map(_.toList).distinct.sortBy(_.mkString("\u0000"))
      else List.empty[List[String]]
    ujson.Obj(
      "version"      -> 2,
      "id"           -> fixture.id,
      "frontend"     -> fixture.frontend,
      "language"     -> fixture.language,
      "nodes"        -> ujson.Arr.from(nodeRecords),
      "edges"        -> ujson.Arr.from(edges),
      "nodeCounts"   -> nodeCounts,
      "edgeCounts"   -> edgeCounts,
      "queryResults" -> ujson.Obj(
        "calls"       -> calls,
        "files"       -> files,
        "identifiers" -> identifiers,
        "literals"    -> literals,
        "locals"      -> locals,
        "methods"     -> methods,
        "parameters"  -> parameters,
        "typeDecls"   -> typeDecls
      ),
      "dataflowFlows" -> flows
    )
  }

  def verify(id: String, cpg: Cpg, dataflowFlows: => List[List[String]] = Nil): Unit = {
    verifyCanonicalVector()
    val rootValue = GuardrailRepoRoot.resolve()
    val schema    =
      ujson.read(Files.readString(rootValue.resolve("guardrails/contracts/cpg-schema.json"), StandardCharsets.UTF_8))
    val defaults = schema("propertyDefaults").obj.toMap
    verifyDefaultRejection(defaults)
    val fixtureValue = fixture(rootValue, id)
    val flows        = if (fixtureValue.dataflow) dataflowFlows else Nil
    if (fixtureValue.dataflow) require(flows.nonEmpty, s"$id dataflow fixture produced no flows")
    val actual       = snapshot(fixtureValue, cpg, flows, defaults)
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
