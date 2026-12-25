package io.shiftleft.semanticcpg.contract

import io.shiftleft.codepropertygraph.generated.{EdgeTypes, GraphSchema, Languages, NodeTypes, Operators, PropertyNames}
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.lang.reflect.Modifier
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path, Paths}
import java.util.Locale
import scala.jdk.CollectionConverters.*

object CpgSchemaContractTests {

  def repoRoot(): Path = {
    val explicit = sys.env.get("JOERN_REPO_ROOT").map(Paths.get(_))
    explicit.getOrElse {
      var current = Paths.get("").toAbsolutePath
      while (current != null && !Files.exists(current.resolve("guardrails/inventory.json"))) {
        current = current.getParent
      }
      if (current == null) throw new IllegalStateException("repository root marker guardrails/inventory.json not found")
      current
    }
  }

  private def sorted(values: java.util.Set[String]): List[String] = values.asScala.toList.sorted

  private def nodeProperties(): ujson.Obj = {
    val entries = GraphSchema.nodeLabels.sorted.map { label =>
      label -> ujson.Arr.from(GraphSchema.getNodePropertyNames(label).toList.sorted.map(ujson.Str(_)))
    }
    ujson.Obj.from(entries)
  }

  private def formalClass(value: AnyRef): String = value.getClass.getSimpleName.replace("$", "")

  private def formalTypes(): Map[String, List[(Int, Int)]] = {
    val result = scala.collection.mutable.LinkedHashMap.empty[String, List[(Int, Int)]]
    for (label <- GraphSchema.nodeLabels.sorted) {
      val nodeKind = GraphSchema.getNodeKindByLabel(label)
      for (property <- GraphSchema.getNodePropertyNames(label).toList.sorted) {
        val propertyKind = GraphSchema.getPropertyKindByName(property)
        result.update(property, result.getOrElse(property, Nil) :+ (nodeKind -> propertyKind))
      }
    }
    result.toMap
  }

  private def propertyTypes(nodePropertiesValue: ujson.Obj): ujson.Obj = {
    val allNodeProperties = nodePropertiesValue.value.values.flatMap(_.arr.map(_.str)).toSet
    val normal            = GraphSchema.normalNodePropertyNames.filter(allNodeProperties.contains).sorted
    val byProperty        = formalTypes()
    val entries           = normal.map { property =>
      val kinds = byProperty.getOrElse(property, Nil)
      require(kinds.nonEmpty, s"no GraphSchema node property metadata for $property")
      val metadata = kinds.map { case (nodeKind, propertyKind) =>
        formalClass(GraphSchema.getNodePropertyFormalType(nodeKind, propertyKind)) ->
          formalClass(GraphSchema.getNodePropertyFormalQuantity(nodeKind, propertyKind))
      }.distinct
      require(metadata.size == 1, s"inconsistent GraphSchema formal metadata for $property: $metadata")
      val (formalType, formalQuantity) = metadata.head
      property -> ujson.Obj("formalType" -> formalType, "formalQuantity" -> formalQuantity)
    }
    ujson.Obj.from(entries)
  }

  private def propertyDefaults(propertyTypesValue: ujson.Obj): ujson.Obj = {
    val defaultsClass  = Class.forName("io.shiftleft.codepropertygraph.generated.PropertyDefaults$")
    val defaultsModule = defaultsClass.getField("MODULE$").get(null)
    val getters        = defaultsClass.getDeclaredMethods
      .filter(method =>
        method.getParameterCount == 0 && !method.getName.startsWith("$") && Modifier.isPublic(method.getModifiers)
      )
      .groupBy(_.getName.toLowerCase(Locale.ROOT))
      .view
      .mapValues(_.head)
      .toMap
    val propertyNames = propertyTypesValue.value.keys.toList.sorted
    val entries       = propertyNames.flatMap { property =>
      getters.get(property.replace("_", "").toLowerCase(Locale.ROOT)).map { getter =>
        getter.invoke(defaultsModule) match {
          case value: String            => property -> ujson.Str(value)
          case value: java.lang.Boolean => property -> ujson.Bool(value.booleanValue)
          case value: java.lang.Integer => property -> ujson.Num(value.doubleValue)
          case value: java.lang.Long    => property -> ujson.Num(value.doubleValue)
          case value => throw new IllegalStateException(s"unsupported PropertyDefaults value for $property: $value")
        }
      }
    }
    ujson.Obj.from(entries)
  }

  private def edgeProperties(): ujson.Obj = {
    val entries = GraphSchema.edgeLabels.sorted.toList.map { label =>
      val value = GraphSchema.getEdgePropertyName(label).map(name => ujson.Str(name)).getOrElse(ujson.Null)
      label -> value
    }
    ujson.Obj.from(entries)
  }

  def cpgVersion(root: Path): String = {
    val build   = Files.readString(root.resolve("build.sbt"), StandardCharsets.UTF_8)
    val pattern = """val cpgVersion\s*=\s*"([^"]+)" """.trim.r
    pattern.findFirstMatchIn(build).map(_.group(1)).getOrElse {
      throw new IllegalStateException("build.sbt is missing val cpgVersion")
    }
  }

  def contract(root: Path): ujson.Value = {
    val nodeProps = nodeProperties()
    val types     = propertyTypes(nodeProps)
    ujson.Obj(
      "version"          -> 2,
      "cpgVersion"       -> cpgVersion(root),
      "nodeTypes"        -> sorted(NodeTypes.ALL),
      "edgeTypes"        -> sorted(EdgeTypes.ALL),
      "properties"       -> sorted(PropertyNames.All),
      "languages"        -> sorted(Languages.ALL),
      "operators"        -> sorted(Operators.ALL),
      "nodeProperties"   -> nodeProps,
      "propertyTypes"    -> types,
      "propertyDefaults" -> propertyDefaults(types),
      "edgeProperties"   -> edgeProperties()
    )
  }

  def assertSourceOfTruth(): Unit = {
    val generatedNodeLabels     = GraphSchema.nodeLabels.toSet
    val generatedNodeProperties = GraphSchema.nodeLabels.flatMap(label => GraphSchema.getNodePropertyNames(label)).toSet
    val generatedEdgeLabels     = GraphSchema.edgeLabels.toSet
    require(generatedNodeLabels == NodeTypes.ALL.asScala.toSet, "GraphSchema node labels differ from NodeTypes.ALL")
    require(
      generatedNodeProperties.subsetOf(PropertyNames.All.asScala.toSet),
      "GraphSchema node properties contain a property outside PropertyNames.All"
    )
    require(generatedEdgeLabels == EdgeTypes.ALL.asScala.toSet, "GraphSchema edge labels differ from EdgeTypes.ALL")
    require(GraphSchema.getNodePropertyNames("TAG_NODE_PAIR").isEmpty, "TAG_NODE_PAIR must remain propertyless")
  }
}

class CpgSchemaContractTests extends AnyWordSpec with Matchers {

  import CpgSchemaContractTests.*

  "the CPG schema contract" should {

    "match the committed schema vocabulary" in {
      val root         = repoRoot()
      val contractDir  = root.resolve("guardrails/contracts")
      val contractPath = contractDir.resolve("cpg-schema.json")
      val actual       = contract(root)
      if (sys.env.get("UPDATE_CONTRACT").contains("1")) {
        Files.createDirectories(contractDir)
        val rendered = ujson.write(actual, indent = 2) + "\n"
        Files.writeString(contractPath, rendered, StandardCharsets.UTF_8)
      }
      Files.exists(contractPath) shouldBe true
      val committed = ujson.read(Files.readString(contractPath, StandardCharsets.UTF_8))
      committed shouldBe actual
      assertSourceOfTruth()
      actual("nodeProperties")("TAG_NODE_PAIR").arr.toList shouldBe Nil
      actual("propertyDefaults")("ORDER").num shouldBe -1
      actual("propertyDefaults")("INDEX").num shouldBe -2
      actual("propertyDefaults")("ARGUMENT_INDEX").num shouldBe -1
      actual("propertyDefaults")("IS_EXTERNAL").bool shouldBe false
    }
  }
}
