package io.shiftleft.semanticcpg.contract

import io.shiftleft.codepropertygraph.generated.{EdgeTypes, GraphSchema, Languages, NodeTypes, Operators, PropertyNames}
import io.shiftleft.semanticcpg.guardrails.LeanObservationSupport
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.lang.reflect.{Method, Modifier, ParameterizedType, Type}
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

  private def camelLabel(label: String): String =
    label
      .split("_")
      .map(part => part.substring(0, 1).toUpperCase(Locale.ROOT) + part.substring(1).toLowerCase(Locale.ROOT))
      .mkString

  private def nodeClasses(): Map[String, Class[?]] = {
    val prefix = "io.shiftleft.codepropertygraph.generated.nodes."
    GraphSchema.nodeLabels.toList.flatMap { label =>
      val simpleName = camelLabel(label)
      try Some(label -> Class.forName(prefix + simpleName))
      catch {
        case _: ClassNotFoundException => None
      }
    }.toMap
  }

  private def returnTypeInfo(method: Method): (String, Type) =
    method.getGenericReturnType match {
      case parameterized: ParameterizedType =>
        val raw      = parameterized.getRawType.asInstanceOf[Class[?]]
        val argument = parameterized.getActualTypeArguments.head
        if (raw.getName == "scala.collection.Iterator") "many" -> argument
        else if (raw.getName == "scala.Option") "zeroOrOne" -> argument
        else throw new IllegalStateException(s"unsupported edge return container ${raw.getName} on ${method.getName}")
      case simpleClass: Class[?] => "one" -> simpleClass
      case other                 =>
        throw new IllegalStateException(s"unsupported return type ${other.getTypeName} on ${method.getName}")
    }

  private def simpleTypeName(value: Type): String = value match {
    case clazz: Class[?] => clazz.getSimpleName
    case other           => other.getTypeName.split('.').last
  }

  private def edgeEndpoints(): ujson.Obj = {
    val prefix            = "io.shiftleft.codepropertygraph.generated.nodes."
    val classes           = nodeClasses()
    val simpleToLabel     = classes.map { case (label, clazz) => clazz.getSimpleName -> label }
    val baseInterfaces    = Set("AstNode", "Expression", "CfgNode", "CallRepr", "Declaration")
    val edgeLabels        = GraphSchema.edgeLabels.toList
    val edgeByNormalized  = edgeLabels.map(label => label.replace("_", "").toLowerCase(Locale.ROOT) -> label).toMap
    val concreteAccessors = GraphSchema.nodeLabels.toList.flatMap { label =>
      val simpleName = camelLabel(label)
      try
        Some(
          label -> Class
            .forName("io.shiftleft.codepropertygraph.generated.neighboraccessors.AccessNeighborsFor" + simpleName)
        )
      catch {
        case _: ClassNotFoundException => None
      }
    }
    val outCardinality = scala.collection.mutable.LinkedHashMap.empty[(String, String, String), (String, Int)]
    val inCardinality  = scala.collection.mutable.LinkedHashMap.empty[(String, String, String), (String, Int)]
    val targetsByBase  = baseInterfaces.map { baseName =>
      val baseClass = Class.forName(prefix + baseName)
      val matching  = classes.filter { case (_, nodeClass) => baseClass.isAssignableFrom(nodeClass) }.keys.toList.sorted
      require(matching.nonEmpty, s"no concrete node labels implement $baseName")
      baseName -> matching
    }.toMap
    val targetLabels: String => List[(String, Int)] = simpleName => {
      if (simpleToLabel.contains(simpleName)) List(simpleToLabel(simpleName) -> 2)
      else
        targetsByBase
          .getOrElse(
            simpleName,
            throw new IllegalStateException(s"unknown edge endpoint type $simpleName from ${classes.size} node classes")
          )
          .map(_ -> 1)
    }
    def recordCardinality(
      map: scala.collection.mutable.LinkedHashMap[(String, String, String), (String, Int)],
      key: (String, String, String),
      cardinality: String,
      priority: Int
    ): Unit =
      map.get(key) match {
        case Some((existing, existingPriority)) if existingPriority > priority                             => ()
        case Some((existing, existingPriority)) if existingPriority == priority && existing != cardinality =>
          throw new IllegalStateException(s"conflicting endpoint cardinality for $key: $existing vs $cardinality")
        case Some(_) => map.update(key, cardinality -> priority)
        case None    => map.update(key, cardinality -> priority)
      }
    for ((sourceLabel, accessorClass) <- concreteAccessors) {
      val methods = accessorClass.getDeclaredMethods
        .filter(method =>
          !Modifier.isStatic(method.getModifiers) && !method.isSynthetic && method.getName.startsWith("_") &&
            method.getName.contains("Via") && (method.getName.endsWith("In") || method.getName.endsWith("Out"))
        )
        .sortBy(_.getName)
      for (method <- methods) {
        val name            = method.getName
        val viaIndex        = name.indexOf("Via")
        val directionSuffix = if (name.endsWith("In")) "In" else "Out"
        val edgeCamel       = name.substring(viaIndex + 3, name.length - directionSuffix.length)
        val edgeLabel       = edgeByNormalized.getOrElse(
          edgeCamel.toLowerCase(Locale.ROOT),
          throw new IllegalStateException(s"unknown edge $edgeCamel in ${method.getName}")
        )
        val (cardinality, targetType) = returnTypeInfo(method)
        val resolvedTargets           = targetLabels(simpleTypeName(targetType))
        if (directionSuffix == "Out") {
          for ((targetLabel, priority) <- resolvedTargets) {
            recordCardinality(outCardinality, (edgeLabel, sourceLabel, targetLabel), cardinality, priority)
          }
        } else {
          for ((resolvedSource, priority) <- resolvedTargets) {
            recordCardinality(inCardinality, (edgeLabel, resolvedSource, sourceLabel), cardinality, priority)
          }
        }
      }
    }
    val allPairs      = (outCardinality.keySet ++ inCardinality.keySet).toList
    val sourcesByEdge = allPairs.groupBy(_._1).view.mapValues(pairs => pairs.map(_._2).distinct.sorted).toMap
    val targetsByEdge = allPairs.groupBy(_._1).view.mapValues(pairs => pairs.map(_._3).distinct.sorted).toMap
    val edgeEntries   = edgeLabels.sorted.map { edgeLabel =>
      val reflected = allPairs.filter(_._1 == edgeLabel)
      val closed    = for {
        source <- sourcesByEdge.getOrElse(edgeLabel, Nil)
        target <- targetsByEdge.getOrElse(edgeLabel, Nil)
      } yield (edgeLabel, source, target)
      val pairs = (reflected ++ closed).distinct
        .sortBy { case (edge, source, target) => (source, target, edge) }
        .map { case (edge, source, target) =>
          ujson.Obj(
            "cardinalityIn"  -> ujson.Str(inCardinality.getOrElse((edge, source, target), "many" -> 0)._1),
            "cardinalityOut" -> ujson.Str(outCardinality.getOrElse((edge, source, target), "many" -> 0)._1),
            "source"         -> ujson.Str(source),
            "target"         -> ujson.Str(target)
          )
        }
      require(pairs.nonEmpty, s"edge $edgeLabel has no reflected endpoint pairs")
      val sources = pairs.map(_.obj("source").str).distinct.sorted
      val targets = pairs.map(_.obj("target").str).distinct.sorted
      edgeLabel -> ujson.Obj(
        "pairs"   -> ujson.Arr.from(pairs),
        "sources" -> ujson.Arr.from(sources.map(ujson.Str(_))),
        "targets" -> ujson.Arr.from(targets.map(ujson.Str(_)))
      )
    }
    require(
      edgeEntries.map(_._1).toSet == GraphSchema.edgeLabels.toSet,
      "edge endpoint metadata keys differ from GraphSchema.edgeLabels"
    )
    ujson.Obj("edges" -> ujson.Obj.from(edgeEntries), "source" -> ujson.Str("GraphSchema neighboraccessors"))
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
      "version"          -> 3,
      "cpgVersion"       -> cpgVersion(root),
      "nodeTypes"        -> sorted(NodeTypes.ALL),
      "edgeTypes"        -> sorted(EdgeTypes.ALL),
      "properties"       -> sorted(PropertyNames.All),
      "languages"        -> sorted(Languages.ALL),
      "operators"        -> sorted(Operators.ALL),
      "nodeProperties"   -> nodeProps,
      "propertyTypes"    -> types,
      "propertyDefaults" -> propertyDefaults(types),
      "edgeProperties"   -> edgeProperties(),
      "edgeEndpoints"    -> edgeEndpoints()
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
    val reflected = edgeEndpoints()
    require(
      reflected("source").str == "GraphSchema neighboraccessors",
      "edge endpoint metadata source must identify neighbor accessors"
    )
    require(
      reflected("edges").obj.keySet == generatedEdgeLabels,
      "reflected edge endpoint metadata keys must equal GraphSchema edge labels"
    )
    for ((edgeLabel, metadata) <- reflected("edges").obj) {
      val pairs = metadata("pairs").arr
      require(pairs.nonEmpty, s"reflected edge $edgeLabel has no endpoint pairs")
      for (pair <- pairs) {
        require(
          generatedNodeLabels.contains(pair("source").str),
          s"reflected edge $edgeLabel source is not a node label"
        )
        require(
          generatedNodeLabels.contains(pair("target").str),
          s"reflected edge $edgeLabel target is not a node label"
        )
        require(
          Set("one", "zeroOrOne", "many").contains(pair("cardinalityOut").str),
          s"reflected edge $edgeLabel out cardinality invalid"
        )
        require(
          Set("one", "zeroOrOne", "many").contains(pair("cardinalityIn").str),
          s"reflected edge $edgeLabel in cardinality invalid"
        )
      }
    }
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
      if (LeanObservationSupport.observeEnabled) {
        LeanObservationSupport.writeContractManifest(
          root,
          "graph-schema.json",
          "graph-schema",
          "schema",
          "contract",
          "guardrails/contracts/cpg-schema.json",
          ujson.read(Files.readString(contractPath, StandardCharsets.UTF_8))
        )
        val behaviorConfig = ujson.read(
          Files.readString(root.resolve("guardrails/contracts/behavior/config.json"), StandardCharsets.UTF_8)
        )
        val fixtures = behaviorConfig("fixtures").arr.toList.sortBy(fixture => fixture("snapshot").str)
        fixtures.foreach { fixture =>
          val snapshotId   = fixture("id").str
          val snapshotPath = fixture("snapshot").str
          val snapshotData = ujson.read(Files.readString(root.resolve(snapshotPath), StandardCharsets.UTF_8))
          LeanObservationSupport.writeContractManifest(
            root,
            s"behavior-snapshot-$snapshotId.json",
            "behavior-snapshot",
            s"behavior-snapshot/$snapshotId",
            "contract",
            snapshotPath,
            snapshotData
          )
        }
      }
    }
  }
}
