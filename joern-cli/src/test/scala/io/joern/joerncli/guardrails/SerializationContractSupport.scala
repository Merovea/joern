package io.joern.joerncli.guardrails

import com.github.tototoshi.csv.{CSVReader, CSVWriter}
import flatgraph.DiffGraphApplier
import flatgraph.formats.graphml.{GraphMLExporter, GraphMLImporter}
import flatgraph.formats.graphson.{GraphSONExporter, GraphSONImporter}
import flatgraph.formats.neo4jcsv.{Neo4jCsvExporter, Neo4jCsvImporter}
import flatgraph.storage.Serialization
import io.joern.dataflowengineoss.slicing.*
import io.joern.joerncli.{CpgBasedTool, JoernExport, JoernVectors}
import io.joern.joerncli.JoernExport.{Format, Representation}
import io.joern.joerncli.guardrails.SerializationGraphSupport.{
  assertNoForbidden,
  comparableDigest,
  describeGraphDifference,
  digest,
  graph,
  schemaDefaults
}
import io.joern.x2cpg.guardrails.GuardrailRepoRoot
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.semanticcpg.guardrails.LeanObservationSupport
import io.shiftleft.codepropertygraph.generated.nodes.{NewFinding, NewKeyValuePair, NewMethod}
import io.shiftleft.semanticcpg.language.*
import io.shiftleft.semanticcpg.utils.FileUtil

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import scala.collection.mutable
import scala.jdk.CollectionConverters.*
import scala.util.Using

object SerializationContractSupport {

  private def filesUnder(directory: Path): List[Path] = {
    val stream = Files.walk(directory)
    try {
      stream.iterator().asScala.filter(Files.isRegularFile(_)).toList.sortBy(_.toString)
    } finally {
      stream.close()
    }
  }

  private def basenames(files: List[Path]): List[String] =
    files.map(_.getFileName.toString).sorted

  private def prepareForWireExport(cpg: Cpg): Unit = {
    val metaData = cpg.metaData.head
    val version  = schemaDefaults(GuardrailRepoRoot.resolve())("VERSION")
    val diff     = Cpg.newDiffGraphBuilder
    diff.setNodeProperty(metaData, "VERSION", version.str)
    DiffGraphApplier.applyDiff(cpg.graph, diff)
  }

  private def writeGraph(cpg: Cpg, destination: Path): Unit = {
    Serialization.writeGraph(cpg.graph, destination)
  }

  private def verifyBinaryRoundTripGraphs(cpg: Cpg): (ujson.Obj, ujson.Obj) = {
    FileUtil.usingTemporaryDirectory("serialization-binary") { tempDir =>
      val cpgPath = tempDir.resolve("cpg.bin")
      writeGraph(cpg, cpgPath)
      Using.resource(CpgBasedTool.loadFromFile(cpgPath.toString)) { loaded =>
        val originalGraph = graph(cpg)
        val loadedGraph   = graph(loaded)
        require(digest(originalGraph) == digest(loadedGraph), "binary CPG roundtrip digest mismatch")
        (originalGraph, loadedGraph)
      }
    }
  }

  def verifyBinaryRoundTrip(cpg: Cpg): Boolean = {
    verifyBinaryRoundTripGraphs(cpg)
    true
  }

  private def remapNeo4jIds(files: List[Path]): Unit = {
    val nodeDataFiles = files.filter(file =>
      file.getFileName.toString.startsWith("nodes_") && file.getFileName.toString.endsWith("_data.csv")
    )
    val edgeDataFiles = files.filter(file =>
      file.getFileName.toString.startsWith("edges_") && file.getFileName.toString.endsWith("_data.csv")
    )
    val idMapping = mutable.HashMap.empty[String, Int]
    var nextId    = 1
    nodeDataFiles.foreach { file =>
      Using.resource(CSVReader.open(file.toFile)) { reader =>
        reader.foreach { row =>
          row.headOption.foreach { oldId =>
            if (!idMapping.contains(oldId)) {
              idMapping.put(oldId, nextId)
              nextId += 1
            }
          }
        }
      }
    }
    nodeDataFiles.foreach { file =>
      val rows = Using.resource(CSVReader.open(file.toFile))(_.all())
      Using.resource(CSVWriter.open(file.toFile, append = false)) { writer =>
        rows.foreach { row =>
          val mapped = row.headOption.map(id => idMapping(id).toString) ++ row.drop(1)
          writer.writeRow(mapped.toSeq)
        }
      }
    }
    edgeDataFiles.foreach { file =>
      val rows = Using.resource(CSVReader.open(file.toFile))(_.all())
      Using.resource(CSVWriter.open(file.toFile, append = false)) { writer =>
        rows.foreach { row =>
          val mapped = List(idMapping(row(0)).toString, idMapping(row(1)).toString) ++ row.drop(2)
          writer.writeRow(mapped.toSeq)
        }
      }
    }
  }

  private def exportImportRoundTrip(cpg: Cpg, format: String): (Boolean, ujson.Obj) = {
    FileUtil.usingTemporaryDirectory(s"serialization-$format") { tempDir =>
      val outDir = tempDir.resolve("out")
      Files.createDirectories(outDir)
      format match {
        case "graphml" =>
          GraphMLExporter.runExport(cpg.graph, outDir)
          val file   = outDir.resolve("export.xml")
          val loaded = Cpg.empty
          try {
            GraphMLImporter.runImport(loaded.graph, file)
            val originalGraph = graph(cpg)
            val importedGraph = graph(loaded)
            require(
              comparableDigest(importedGraph, collapseWhitespace = true, dropOverlays = true) ==
                comparableDigest(originalGraph, collapseWhitespace = true, dropOverlays = true),
              s"graphml mismatch: ${describeGraphDifference(originalGraph, importedGraph)}"
            )
            (true, importedGraph)
          } finally loaded.close()
        case "graphson" =>
          GraphSONExporter.runExport(cpg.graph, outDir)
          val file   = outDir.resolve("export.json")
          val loaded = Cpg.empty
          try {
            GraphSONImporter.runImport(loaded.graph, file)
            val originalGraph = graph(cpg)
            val importedGraph = graph(loaded)
            require(
              digest(importedGraph) == digest(originalGraph),
              s"graphson mismatch: ${describeGraphDifference(originalGraph, importedGraph)}"
            )
            (true, importedGraph)
          } finally loaded.close()
        case "neo4jcsv" =>
          Neo4jCsvExporter.runExport(cpg.graph, outDir)
          val files = filesUnder(outDir).filter { file =>
            val name = file.getFileName.toString
            name.endsWith("_header.csv") || name.endsWith("_data.csv")
          }
          val loaded = Cpg.empty
          try {
            remapNeo4jIds(files)
            Neo4jCsvImporter.runImport(loaded.graph, files)
            val originalGraph = graph(cpg)
            val importedGraph = graph(loaded)
            require(
              comparableDigest(importedGraph, dropEmptyStrings = true) == comparableDigest(
                originalGraph,
                dropEmptyStrings = true
              ),
              s"neo4jcsv mismatch: ${describeGraphDifference(originalGraph, importedGraph)}"
            )
            (true, importedGraph)
          } finally loaded.close()
        case other => throw new IllegalArgumentException(s"unsupported serialization roundtrip $other")
      }
    }
  }

  def verifyExportImportRoundTrips(cpg: Cpg): Boolean =
    List("graphml", "graphson", "neo4jcsv").forall(format => exportImportRoundTrip(cpg, format)._1)

  private def dotDumpObservation(cpg: Cpg): List[String] = {
    val representations = List(
      Representation.Ast   -> "ast",
      Representation.Cfg   -> "cfg",
      Representation.Cdg   -> "cdg",
      Representation.Ddg   -> "ddg",
      Representation.Pdg   -> "pdg",
      Representation.Cpg14 -> "cpg"
    )
    val observed = List.newBuilder[String]
    representations.foreach { case (representation, suffix) =>
      FileUtil.usingTemporaryDirectory(s"serialization-dot-$suffix") { tempDir =>
        JoernExport.exportCpg(cpg, representation, Format.Dot, tempDir)
        val files = filesUnder(tempDir)
        files.foreach { file =>
          val text = Files.readString(file, StandardCharsets.UTF_8)
          require(text.contains("digraph"), s"dot file ${file.getFileName} missing digraph header")
          require(
            file.getFileName.toString.matches(s"^[0-9]+-$suffix\\.dot$$"),
            s"unexpected dot file name ${file.getFileName}"
          )
        }
        observed ++= basenames(files)
      }
    }
    observed.result().sorted
  }

  def dotObservations(cpg: Cpg): (List[String], List[String]) = {
    val dumpFiles      = dotDumpObservation(cpg)
    val flatgraphFiles = FileUtil.usingTemporaryDirectory("serialization-dot-all") { tempDir =>
      JoernExport.exportCpg(cpg, Representation.All, Format.Dot, tempDir)
      val files = filesUnder(tempDir)
      files.foreach { file =>
        val text = Files.readString(file, StandardCharsets.UTF_8)
        require(text.contains("digraph"), s"dot file ${file.getFileName} missing digraph header")
      }
      basenames(files)
    }
    FileUtil.usingTemporaryDirectory("serialization-dot-cpg") { tempDir =>
      JoernExport.exportCpg(cpg, Representation.Cpg, Format.Dot, tempDir)
      val files = filesUnder(tempDir)
      require(files.nonEmpty, "dot cpg export produced no files")
      files.foreach { file =>
        val text = Files.readString(file, StandardCharsets.UTF_8)
        require(text.contains("digraph"), s"dot file ${file.getFileName} missing digraph header")
      }
    }
    (dumpFiles, flatgraphFiles)
  }

  private def wireFiles(cpg: Cpg, format: String): List[String] = {
    FileUtil.usingTemporaryDirectory(s"serialization-wire-$format") { tempDir =>
      format match {
        case "graphml" =>
          GraphMLExporter.runExport(cpg.graph, tempDir)
        case "graphson" =>
          GraphSONExporter.runExport(cpg.graph, tempDir)
        case "neo4jcsv" =>
          Neo4jCsvExporter.runExport(cpg.graph, tempDir)
        case other => throw new IllegalArgumentException(s"unsupported wire format $other")
      }
      val files = filesUnder(tempDir)
      format match {
        case "graphml" =>
          require(files.map(_.getFileName.toString) == List("export.xml"), "graphml export file mismatch")
          require(
            Files.readString(tempDir.resolve("export.xml"), StandardCharsets.UTF_8).contains("<graphml"),
            "graphml root mismatch"
          )
        case "graphson" =>
          require(files.map(_.getFileName.toString) == List("export.json"), "graphson export file mismatch")
          val text = Files.readString(tempDir.resolve("export.json"), StandardCharsets.UTF_8)
          require(text.contains("g:Vertex") && text.contains("g:Edge"), "graphson wire marker mismatch")
        case "neo4jcsv" =>
          val names = basenames(files)
          require(names.length >= 2, "neo4jcsv export produced fewer than two files")
          require(names.exists(_.endsWith("_header.csv")), "neo4jcsv export missing header file")
          require(names.exists(_.endsWith("_data.csv")), "neo4jcsv export missing data file")
          val headers     = files.filter(_.getFileName.toString.endsWith("_header.csv"))
          val nodeHeaders = headers.filter(_.getFileName.toString.startsWith("nodes_"))
          val edgeHeaders = headers.filter(_.getFileName.toString.startsWith("edges_"))
          require(nodeHeaders.nonEmpty && edgeHeaders.nonEmpty, "neo4jcsv export missing node or edge header file")
          nodeHeaders.foreach { header =>
            val text = Files.readString(header, StandardCharsets.UTF_8)
            require(
              text.contains(":ID") && text.contains(":LABEL"),
              s"neo4jcsv node header ${header.getFileName} missing markers"
            )
          }
          edgeHeaders.foreach { header =>
            val text = Files.readString(header, StandardCharsets.UTF_8)
            require(
              text.contains(":START_ID") && text.contains(":END_ID") && text.contains(":TYPE"),
              s"neo4jcsv edge header ${header.getFileName} missing markers"
            )
          }
          val expectedPattern = "^(nodes|edges)_.+_(header|data|cypher)\\.csv$".r
          names.foreach { name =>
            require(expectedPattern.matches(name), s"unexpected neo4jcsv file $name")
          }
        case other => throw new IllegalArgumentException(s"unsupported wire format $other")
      }
      format match {
        case "neo4jcsv" => basenames(files)
        case _          => basenames(files)
      }
    }
  }

  def sliceObservations(cpg: Cpg): (List[String], List[String]) = {
    val dataflowConfig = DataFlowConfig(sinkPatternFilter = Some(".*sink.*"))
    val dataflowSlice  = DataFlowSlicing
      .calculateDataFlowSlice(cpg, dataflowConfig)
      .getOrElse(throw new AssertionError("data-flow slice was empty"))
    val dataflowJson    = dataflowSlice.toJsonPretty
    val decodedDataflow = upickle.default.read[DataFlowSlice](dataflowJson)
    require(decodedDataflow == dataflowSlice, "data-flow slice decode mismatch")
    val dataflowKeys = ujson.read(dataflowJson).obj.keys.toList.sorted
    require(dataflowKeys == List("$type", "edges", "nodes"), s"data-flow slice keys mismatch: $dataflowKeys")
    val usageSlice   = UsageSlicing.calculateUsageSlice(cpg, UsagesConfig())
    val usageJson    = usageSlice.toJsonPretty
    val decodedUsage = upickle.default.read[ProgramUsageSlice](usageJson)
    require(decodedUsage == usageSlice, "usage slice decode mismatch")
    val usageKeys = ujson.read(usageJson).obj.keys.toList.sorted
    require(usageKeys == List("$type", "objectSlices", "userDefinedTypes"), s"usage slice keys mismatch: $usageKeys")
    (dataflowKeys, usageKeys)
  }

  def vectorObservations(cpg: Cpg): List[String] = {
    FileUtil.usingTemporaryDirectory("serialization-vectors") { tempDir =>
      val cpgPath = tempDir.resolve("cpg.bin")
      writeGraph(cpg, cpgPath)
      val vectorsPath = tempDir.resolve("vectors.json")
      JoernVectors.run(JoernVectors.Config(cpgPath.toString, outFile = Some(vectorsPath.toString)))
      val keys = ujson.read(Files.readString(vectorsPath, StandardCharsets.UTF_8)).obj.keys.toList.sorted
      require(keys == List("edges", "objects", "vectors"), s"vectors JSON keys mismatch: $keys")
      val featurePath = tempDir.resolve("vectors-features.json")
      JoernVectors.run(JoernVectors.Config(cpgPath.toString, outFile = Some(featurePath.toString), dimToFeature = true))
      val featureKeys = ujson.read(Files.readString(featurePath, StandardCharsets.UTF_8)).obj.keys.toList.sorted
      require(
        featureKeys == List("dimToFeature", "edges", "objects", "vectors"),
        s"vectors feature keys mismatch: $featureKeys"
      )
      keys
    }
  }

  def sarifObservation(): ujson.Obj = {
    val cpg = Cpg.empty
    try {
      val diff    = Cpg.newDiffGraphBuilder
      val method  = NewMethod().name("Foo").lineNumber(2).filename("Bar.java").code("public foo()")
      val finding = NewFinding()
        .evidence(Iterator.single(method))
        .keyValuePairs(
          List(
            NewKeyValuePair().key("name").value("f1"),
            NewKeyValuePair().key("title").value("Rule 1"),
            NewKeyValuePair().key("description").value("something bad happened"),
            NewKeyValuePair().key("score").value("8.0")
          )
        )
      diff.addNode(method).addNode(finding)
      DiffGraphApplier.applyDiff(cpg.graph, diff)
      val json    = ujson.read(cpg.finding.toSarifJson(pretty = true))
      val runs    = json("runs").arr
      val run     = runs.head
      val results = run("results").arr
      val rules   = run("tool")("driver")("rules").arr
      require(json("version").str == "2.1.0", "SARIF version mismatch")
      require(
        json(
          "$schema"
        ).str == "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json",
        "SARIF schema mismatch"
      )
      require(runs.size == 1 && results.size == 1 && rules.size == 1, "SARIF result/rule/run count mismatch")
      ujson.Obj(
        "resultCount" -> results.size,
        "ruleCount"   -> rules.size,
        "runCount"    -> runs.size,
        "schema"      -> json("$schema").str,
        "version"     -> json("version").str
      )
    } finally cpg.close()
  }

  private def labelCounts(records: ujson.Arr): ujson.Obj = {
    val counts = scala.collection.mutable.HashMap.empty[String, Int]
    records.arr.foreach { record =>
      val label = record("label").str
      counts.update(label, counts.getOrElse(label, 0) + 1)
    }
    ujson.Obj.from(counts.toList.sortBy(_._1).map { case (label, count) => label -> ujson.Num(count.toDouble) })
  }

  private def runtimeFormat(
    id: String,
    collapseWhitespace: Boolean,
    dropOverlays: Boolean,
    dropEmptyStrings: Boolean,
    observedGraph: ujson.Obj
  ): ujson.Obj =
    ujson.Obj(
      "id"                 -> ujson.Str(id),
      "collapseWhitespace" -> ujson.Bool(collapseWhitespace),
      "dropOverlays"       -> ujson.Bool(dropOverlays),
      "dropEmptyStrings"   -> ujson.Bool(dropEmptyStrings),
      "observedGraph"      -> ujson.Obj("nodes" -> observedGraph("nodes"), "edges" -> observedGraph("edges"))
    )

  private def roundTripsDocumentWithRuntime(cpg: Cpg): (ujson.Obj, ujson.Obj) = {
    prepareForWireExport(cpg)
    val liveGraph  = graph(cpg)
    val graphValue = ujson.Obj(
      "nodes"      -> liveGraph("nodes"),
      "edges"      -> liveGraph("edges"),
      "nodeCounts" -> labelCounts(liveGraph("nodes").arr),
      "edgeCounts" -> labelCounts(liveGraph("edges").arr)
    )
    val graphDigest = digest(ujson.Obj("nodes" -> liveGraph("nodes"), "edges" -> liveGraph("edges")))
    require(
      digest(ujson.Obj("nodes" -> graphValue("nodes"), "edges" -> graphValue("edges"))) == graphDigest,
      "live graph digest mismatch"
    )
    val (binaryOriginalGraph, binaryLoadedGraph) = verifyBinaryRoundTripGraphs(cpg)
    val binaryRoundTrip                          = digest(binaryOriginalGraph) == digest(binaryLoadedGraph)
    val roundTripFormats                         = List("graphml", "graphson", "neo4jcsv")
    val roundTripResults = roundTripFormats.map(format => format -> exportImportRoundTrip(cpg, format)).toMap
    val roundTripEqual   = roundTripResults.view.mapValues(_._1).toMap
    require(roundTripEqual.values.forall(identity), s"wire export-import roundtrip mismatch: $roundTripEqual")
    val (dotDumpFiles, dotFlatgraphFiles)   = dotObservations(cpg)
    val graphmlFiles                        = wireFiles(cpg, "graphml")
    val graphsonFiles                       = wireFiles(cpg, "graphson")
    val neo4jcsvFiles                       = wireFiles(cpg, "neo4jcsv")
    val (sliceDataflowKeys, sliceUsageKeys) = sliceObservations(cpg)
    val vectorsKeys                         = vectorObservations(cpg)
    val sarif                               = sarifObservation()
    require(digest(graph(cpg)) == graphDigest, "serialization checks mutated live graph digest")
    val roundTrips = ujson.Arr.from(
      List("graphml", "graphson", "neo4jcsv", "sarif", "slice-dataflow-json", "slice-usage-json", "vectors-json").map {
        id =>
          ujson.Obj("id" -> ujson.Str(id), "equal" -> ujson.Bool(roundTripEqual.getOrElse(id, true)))
      }
    )
    val observations = ujson.Obj(
      "binaryRoundTrip"   -> ujson.Bool(binaryRoundTrip),
      "dotDumpFiles"      -> ujson.Arr.from(dotDumpFiles.map(ujson.Str(_))),
      "dotFlatgraphFiles" -> ujson.Arr.from(dotFlatgraphFiles.map(ujson.Str(_))),
      "graphmlFiles"      -> ujson.Arr.from(graphmlFiles.map(ujson.Str(_))),
      "graphsonFiles"     -> ujson.Arr.from(graphsonFiles.map(ujson.Str(_))),
      "neo4jcsvFiles"     -> ujson.Arr.from(neo4jcsvFiles.map(ujson.Str(_))),
      "sarif"             -> sarif,
      "sliceDataflowKeys" -> ujson.Arr.from(sliceDataflowKeys.map(ujson.Str(_))),
      "sliceUsageKeys"    -> ujson.Arr.from(sliceUsageKeys.map(ujson.Str(_))),
      "vectorsKeys"       -> ujson.Arr.from(vectorsKeys.map(ujson.Str(_)))
    )
    assertNoForbidden(graphValue, "serialization graph")
    assertNoForbidden(observations, "serialization observations")
    val document = ujson.Obj(
      "version"         -> 1,
      "fixtureId"       -> "serialization-oracle",
      "sourceFixture"   -> "cli/fixtures/flow/flow.c",
      "graph"           -> graphValue,
      "graphDigest"     -> graphDigest,
      "nodeCount"       -> graphValue("nodes").arr.size,
      "edgeCount"       -> graphValue("edges").arr.size,
      "nodeLabelCounts" -> graphValue("nodeCounts"),
      "edgeLabelCounts" -> graphValue("edgeCounts"),
      "roundTrips"      -> roundTrips,
      "observations"    -> observations
    )
    require(document("observations")("binaryRoundTrip").bool, "binary CPG roundtrip failed")
    val fixturePath = "guardrails/contracts/cli/fixtures/flow/flow.c"
    val runtimeData = ujson.Obj(
      "version"       -> 1,
      "fixturePath"   -> fixturePath,
      "fixtureSha256" -> LeanObservationSupport.sha256FileLf(GuardrailRepoRoot.resolve().resolve(fixturePath)),
      "sourceGraph"   -> ujson.Obj("nodes" -> liveGraph("nodes"), "edges" -> liveGraph("edges")),
      "formats"       -> ujson.Arr.from(
        List(
          runtimeFormat(
            "cpg-binary",
            collapseWhitespace = false,
            dropOverlays = false,
            dropEmptyStrings = false,
            binaryLoadedGraph
          ),
          runtimeFormat(
            "graphml",
            collapseWhitespace = true,
            dropOverlays = true,
            dropEmptyStrings = false,
            roundTripResults("graphml")._2
          ),
          runtimeFormat(
            "graphson",
            collapseWhitespace = false,
            dropOverlays = false,
            dropEmptyStrings = false,
            roundTripResults("graphson")._2
          ),
          runtimeFormat(
            "neo4jcsv",
            collapseWhitespace = false,
            dropOverlays = false,
            dropEmptyStrings = true,
            roundTripResults("neo4jcsv")._2
          )
        )
      )
    )
    (document, runtimeData)
  }

  def roundTripsDocument(cpg: Cpg): ujson.Obj =
    roundTripsDocumentWithRuntime(cpg)._1

  def verifyRoundTripsContract(cpg: Cpg): Unit = {
    val root              = GuardrailRepoRoot.resolve()
    val contractPath      = root.resolve("guardrails/contracts/serialization/roundtrips.json")
    val (actual, runtime) = roundTripsDocumentWithRuntime(cpg)
    if (sys.env.get("UPDATE_CONTRACT").contains("1")) {
      Files.writeString(contractPath, ujson.write(actual, indent = 2) + "\n", StandardCharsets.UTF_8)
    }
    val committed = ujson.read(Files.readString(contractPath, StandardCharsets.UTF_8))
    require(
      committed == actual,
      s"serialization roundtrips contract drift:\ncommitted=${ujson.write(committed)}\nactual=${ujson.write(actual)}"
    )
    if (LeanObservationSupport.observeEnabled) {
      val inputPath = "guardrails/contracts/serialization/roundtrips.json"
      LeanObservationSupport.writeContractManifest(
        root,
        "serialization-graph-contract.json",
        "serialization-graph",
        "serialization",
        "contract",
        inputPath,
        committed
      )
      LeanObservationSupport.writeContractManifest(
        root,
        "serialization-graph-runtime.json",
        "serialization-graph",
        "serialization",
        "runtime",
        inputPath,
        runtime
      )
    }
  }

  def assertSupportInvariants(): Unit = {
    require(LeanObservationSupport.normalizeLf("a\r\nb\r\n") == "a\nb\n", "normalizeLf CRLF fixture")
    require(LeanObservationSupport.normalizeLf("a\rb\r") == "a\nb\n", "normalizeLf lone CR fixture")
    require(LeanObservationSupport.normalizeLf("a\nb") == "a\nb", "normalizeLf no trailing LF fixture")
    require(LeanObservationSupport.normalizeLf("a\n\n\n") == "a\n\n\n", "normalizeLf multiple trailing LF fixture")
    require(
      LeanObservationSupport.sha256Lf("a\r\nb\r\n") == LeanObservationSupport.sha256Lf("a\nb\n"),
      "normalizeLf digest fixture"
    )
    val nodeKey        = "a" * 64
    val nodeProperties = ujson.Obj("NAME" -> ujson.Str("file.c"))
    val duplicateNode  =
      ujson.Obj("key" -> ujson.Str(nodeKey), "label" -> ujson.Str("FILE"), "properties" -> nodeProperties)
    val edge = ujson.Obj(
      "dst"      -> ujson.Str(nodeKey),
      "label"    -> ujson.Str("AST"),
      "property" -> ujson.Null,
      "src"      -> ujson.Str(nodeKey)
    )
    val graphValue = ujson.Obj("nodes" -> ujson.Arr(duplicateNode, duplicateNode), "edges" -> ujson.Arr(edge))
    val comparable = SerializationGraphSupport.comparableGraph(graphValue)
    require(comparable("nodes").arr.size == 2, "comparableGraph must preserve duplicate node records")
    require(comparable("edges").arr.size == 1, "comparableGraph must preserve edges")
    val conflictingProperties = ujson.Obj("NAME" -> ujson.Str("other.c"))
    val conflictingNode       =
      ujson.Obj("key" -> ujson.Str(nodeKey), "label" -> ujson.Str("FILE"), "properties" -> conflictingProperties)
    val conflictingGraph = ujson.Obj("nodes" -> ujson.Arr(duplicateNode, conflictingNode), "edges" -> ujson.Arr(edge))
    var rejected         = false
    try SerializationGraphSupport.comparableGraph(conflictingGraph)
    catch {
      case _: IllegalArgumentException => rejected = true
    }
    require(rejected, "comparableGraph must reject conflicting duplicate node payloads")
  }

  def verifyDotRepresentations(cpg: Cpg): Unit = {
    prepareForWireExport(cpg)
    val root      = GuardrailRepoRoot.resolve()
    val committed = ujson.read(
      Files.readString(root.resolve("guardrails/contracts/serialization/roundtrips.json"), StandardCharsets.UTF_8)
    )
    val graphValue = committed("graph")
    val liveGraph  = graph(cpg)
    require(liveGraph("nodes") == graphValue("nodes"), "dot live nodes differ from serialization graph")
    require(liveGraph("edges") == graphValue("edges"), "dot live edges differ from serialization graph")
    val (dotDumpFiles, dotFlatgraphFiles) = dotObservations(cpg)
    val methodCount                       = graphValue("nodeCounts")("METHOD").num.toInt
    require(dotDumpFiles.size == methodCount * 6, s"dot dump file count mismatch: ${dotDumpFiles.size}")
    require(dotFlatgraphFiles == List("export.dot"), s"dot flatgraph files mismatch: $dotFlatgraphFiles")
    require(
      committed("observations")("dotDumpFiles") == ujson.Arr.from(dotDumpFiles.map(ujson.Str(_))),
      "dot dump files differ from committed observations"
    )
    require(
      committed("observations")("dotFlatgraphFiles") == ujson.Arr.from(dotFlatgraphFiles.map(ujson.Str(_))),
      "dot flatgraph files differ from committed observations"
    )
  }
}
