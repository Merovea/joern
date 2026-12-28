package io.joern.joerncli.guardrails

import io.joern.x2cpg.guardrails.{BehaviorSnapshotSupport, GuardrailRepoRoot}
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.codepropertygraph.generated.nodes.StoredNode
import io.shiftleft.semanticcpg.language.*

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import java.security.MessageDigest

object SerializationGraphSupport {
  private val forbiddenPatterns: List[scala.util.matching.Regex] = List(
    """(?:^|[\s"'(=,:;])[A-Za-z]:[\\/]""".r,
    """(?:^|[\s"'(=,:;])/(?:Users|home|tmp|var/folders)/""".r,
    """(?i)(?:^|[\\/])users[\\/]""".r,
    """rustc_fingerprint""".r,
    """rustc \d+\.\d+\.\d+""".r,
    """x86_64-pc-windows-msvc""".r,
    """target[\\/]\.rustc_info\.json""".r
  )

  private def sha256Hex(value: String): String = {
    val digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))
    digest.map(byteValue => f"${byteValue & 0xff}%02x").mkString
  }

  private def normalizeString(label: String, propertyName: String, value: String): String = {
    val normalizedLf = value.replace("\r\n", "\n").replace("\r", "\n")
    val normalized   =
      if ((label == "FILE" && propertyName == "NAME") || propertyName == "FILENAME") {
        val parts = normalizedLf.replace('\\', '/').split('/').filter(_.nonEmpty)
        if (parts.isEmpty) "/" else parts.last
      } else if (label == "CONFIG_FILE" && propertyName == "NAME") {
        normalizedLf.replace('\\', '/')
      } else {
        normalizedLf
      }
    forbiddenPatterns.foreach { pattern =>
      require(
        pattern.findFirstIn(normalized).isEmpty,
        s"property $label.$propertyName contains forbidden absolute path or host/toolchain data"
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
      ujson.Arr.from(
        values.toList
          .map(item => normalizeValue(label, propertyName, item))
          .sortBy(BehaviorSnapshotSupport.canonicalJson)
      )
    case values: scala.collection.Seq[?] =>
      ujson.Arr.from(values.map(item => normalizeValue(label, propertyName, item)))
    case values: Array[?] =>
      ujson.Arr.from(values.toList.map(item => normalizeValue(label, propertyName, item)))
    case other => throw new IllegalArgumentException(s"unsupported property value for $label.$propertyName: $other")
  }

  def schemaDefaults(root: Path): collection.Map[String, ujson.Value] = {
    val schema =
      ujson.read(Files.readString(root.resolve("guardrails/contracts/cpg-schema.json"), StandardCharsets.UTF_8))
    schema("propertyDefaults").obj.toMap
  }

  private def normalizeProperties(node: StoredNode, defaults: collection.Map[String, ujson.Value]): ujson.Obj = {
    val label   = node.label
    val entries = node.properties.toList
      .filterNot { case (propertyName, value) =>
        (label == "META_DATA" && (propertyName == "HASH" || propertyName == "ROOT")) || value == null || value == None
      }
      .sortBy(_._1)
      .flatMap { case (propertyName, value) =>
        val normalized = normalizeValue(label, propertyName, value)
        val isDefault  = defaults.get(propertyName).contains(normalized)
        if (label == "META_DATA" && propertyName == "VERSION" && isDefault) None
        else {
          require(!isDefault, s"node property $propertyName equals schema default for label $label")
          Some(propertyName -> normalized)
        }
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
    val payloadKey = BehaviorSnapshotSupport.canonicalJson(payload)
    val record     =
      ujson.Obj("key" -> ujson.Str(sha256Hex(payloadKey)), "label" -> ujson.Str(label), "properties" -> properties)
    payloadKey -> record
  }

  private def normalizeEdgeProperty(value: Any): ujson.Value = value match {
    case stringValue: String   => ujson.Str(stringValue.replace("\r\n", "\n").replace("\r", "\n"))
    case intValue: Int         => normalizeInteger(intValue.toLong)
    case longValue: Long       => normalizeInteger(longValue)
    case booleanValue: Boolean => ujson.Bool(booleanValue)
    case other                 => throw new IllegalArgumentException(s"unsupported edge property: $other")
  }

  def graph(cpg: Cpg): ujson.Obj = {
    val root            = GuardrailRepoRoot.resolve()
    val defaults        = schemaDefaults(root)
    val storedNodes     = cpg.graph.allNodes.collect { case node: StoredNode => node }.toList
    val normalizedNodes = storedNodes.map(node => normalizedNodeRecord(node, defaults)).sortBy(_._1)
    val nodeRecords     = normalizedNodes.map(_._2)
    val keyByNodeId     = storedNodes.map { node =>
      node.id() -> normalizedNodeRecord(node, defaults)._2("key").str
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
        BehaviorSnapshotSupport.canonicalJson(record) -> record
      }
      .toList
      .sortBy(_._1)
      .map(_._2)
    ujson.Obj("nodes" -> ujson.Arr.from(nodeRecords), "edges" -> ujson.Arr.from(edges))
  }

  def digest(graphValue: ujson.Obj): String =
    sha256Hex(BehaviorSnapshotSupport.canonicalJson(graphValue))

  def assertNoForbidden(value: ujson.Value, context: String): Unit = value match {
    case ujson.Str(stringValue) =>
      forbiddenPatterns.foreach { pattern =>
        require(
          pattern.findFirstIn(stringValue).isEmpty,
          s"$context contains forbidden absolute path or host/toolchain data"
        )
      }
    case ujson.Arr(values) => values.foreach(item => assertNoForbidden(item, context))
    case ujson.Obj(values) => values.values.foreach(item => assertNoForbidden(item, context))
    case _                 =>
  }

  private def normalizeComparableValue(value: ujson.Value, collapseWhitespace: Boolean): ujson.Value = value match {
    case ujson.Str(stringValue) =>
      ujson.Str(if (collapseWhitespace) stringValue.replaceAll("\\s+", " ") else stringValue)
    case ujson.Arr(values) => ujson.Arr.from(values.map(item => normalizeComparableValue(item, collapseWhitespace)))
    case other             => other
  }

  def comparableGraph(
    graphValue: ujson.Obj,
    collapseWhitespace: Boolean = false,
    dropOverlays: Boolean = false,
    dropEmptyStrings: Boolean = false
  ): ujson.Obj = {
    val normalizedKeyByOriginalKey = scala.collection.mutable.LinkedHashMap.empty[String, (String, String)]
    val normalizedEntries          = graphValue("nodes").arr.toList.map { node =>
      val label      = node("label").str
      val properties = node("properties").obj.toSeq
        .filterNot { case (name, _) => dropOverlays && label == "META_DATA" && name == "OVERLAYS" }
        .filterNot { case (_, value) => dropEmptyStrings && value == ujson.Str("") }
        .sortBy(_._1)
        .map { case (name, value) => name -> normalizeComparableValue(value, collapseWhitespace) }
      val normalizedProperties = ujson.Obj.from(properties)
      val normalizedKey        = sha256Hex(
        BehaviorSnapshotSupport
          .canonicalJson(ujson.Obj("label" -> ujson.Str(label), "properties" -> normalizedProperties))
      )
      val originalKey  = node("key").str
      val originalText = BehaviorSnapshotSupport.canonicalJson(
        ujson.Obj("label" -> ujson.Str(label), "properties" -> node("properties"))
      )
      normalizedKeyByOriginalKey.get(originalKey) match {
        case Some((existingText, existingKey)) if existingText != originalText || existingKey != normalizedKey =>
          throw new IllegalArgumentException(s"duplicate node key with conflicting payload: $originalKey")
        case Some(_) =>
        case None    => normalizedKeyByOriginalKey.update(originalKey, (originalText, normalizedKey))
      }
      ujson.Obj("key" -> ujson.Str(normalizedKey), "label" -> ujson.Str(label), "properties" -> normalizedProperties)
    }
    val normalizedNodes = normalizedEntries.sortBy(record => BehaviorSnapshotSupport.canonicalJson(record))
    val normalizedEdges = graphValue("edges").arr
      .map { edge =>
        val normalizedProperty = edge("property") match {
          case ujson.Str(stringValue) if collapseWhitespace => ujson.Str(stringValue.replaceAll("\\s+", " "))
          case ujson.Str(stringValue) if dropEmptyStrings && stringValue.isEmpty => ujson.Null
          case other                                                             => other
        }
        ujson.Obj(
          "dst"      -> ujson.Str(normalizedKeyByOriginalKey(edge("dst").str)._2),
          "label"    -> edge("label"),
          "property" -> normalizedProperty,
          "src"      -> ujson.Str(normalizedKeyByOriginalKey(edge("src").str)._2)
        )
      }
      .toList
      .sortBy(record => BehaviorSnapshotSupport.canonicalJson(record))
    ujson.Obj("nodes" -> ujson.Arr.from(normalizedNodes), "edges" -> ujson.Arr.from(normalizedEdges))
  }

  def comparableDigest(
    graphValue: ujson.Obj,
    collapseWhitespace: Boolean = false,
    dropOverlays: Boolean = false,
    dropEmptyStrings: Boolean = false
  ): String = {
    val normalized = comparableGraph(graphValue, collapseWhitespace, dropOverlays, dropEmptyStrings)
    digest(normalized)
  }

  def describeGraphDifference(expected: ujson.Obj, actual: ujson.Obj): String = {
    val expectedNodes = expected("nodes").arr.map(node => node("key").str -> node).toMap
    val actualNodes   = actual("nodes").arr.map(node => node("key").str -> node).toMap
    val missingNodes  = expectedNodes.keys.filterNot(actualNodes.contains).take(5).toList
    val extraNodes    = actualNodes.keys.filterNot(expectedNodes.contains).take(5).toList
    val changedNodes  = expectedNodes.keys
      .filter(key => actualNodes.contains(key) && expectedNodes(key) != actualNodes(key))
      .take(5)
      .toList
    val expectedEdges = expected("edges").arr.map(edge => BehaviorSnapshotSupport.canonicalJson(edge)).toSet
    val actualEdges   = actual("edges").arr.map(edge => BehaviorSnapshotSupport.canonicalJson(edge)).toSet
    val missingEdges  = (expectedEdges -- actualEdges).take(3)
    val extraEdges    = (actualEdges -- expectedEdges).take(3)
    val nodeDetails   = changedNodes.map(key =>
      s"$key expected=${ujson.write(expectedNodes(key))} actual=${ujson.write(actualNodes(key))}"
    )
    val missingDetails = missingNodes.map(key => ujson.write(expectedNodes(key)))
    val extraDetails   = extraNodes.map(key => ujson.write(actualNodes(key)))
    s"nodes expected=${expectedNodes.size} actual=${actualNodes.size} missing=$missingDetails extra=$extraDetails changed=${changedNodes ++ nodeDetails} edges expected=${expectedEdges.size} actual=${actualEdges.size} missing=${missingEdges.mkString("|")} extra=${extraEdges.mkString("|")}"
  }
}
