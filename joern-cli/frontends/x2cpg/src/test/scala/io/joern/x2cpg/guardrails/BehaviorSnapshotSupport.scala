package io.joern.x2cpg.guardrails

import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.semanticcpg.language.*

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}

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

  def snapshot(fixture: Fixture, cpg: Cpg, dataflowFlows: List[List[String]]): ujson.Value = {
    val nodeCounts  = sortedCounts(cpg.graph.allNodes.map(_.label).toList)
    val edgeCounts  = sortedCounts(cpg.graph.allEdges.map(_.label).toList)
    val methods     = cpg.method.fullName.l.sorted
    val calls       = cpg.call.name.l.sorted
    val identifiers = cpg.identifier.name.l.sorted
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
      "version"      -> 1,
      "id"           -> fixture.id,
      "frontend"     -> fixture.frontend,
      "language"     -> fixture.language,
      "nodeCounts"   -> nodeCounts,
      "edgeCounts"   -> edgeCounts,
      "queryResults" -> ujson
        .Obj("methods" -> methods, "calls" -> calls, "identifiers" -> identifiers, "files" -> files),
      "dataflowFlows" -> flows
    )
  }

  def verify(id: String, cpg: Cpg, dataflowFlows: => List[List[String]] = Nil): Unit = {
    val rootValue    = GuardrailRepoRoot.resolve()
    val fixtureValue = fixture(rootValue, id)
    val flows        = if (fixtureValue.dataflow) dataflowFlows else Nil
    if (fixtureValue.dataflow) require(flows.nonEmpty, s"$id dataflow fixture produced no flows")
    val actual       = snapshot(fixtureValue, cpg, flows)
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
