package io.joern.dataflowengineoss.guardrails

import io.joern.dataflowengineoss.DefaultSemantics
import io.joern.dataflowengineoss.language.*
import io.joern.dataflowengineoss.queryengine.EngineContext
import io.joern.dataflowengineoss.semanticsloader.{NilSemantics, Semantics}
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.semanticcpg.language.*
import io.shiftleft.semanticcpg.language.ICallResolver

object DataflowSnapshotSupport {

  def semantics(regex: String): Semantics =
    DefaultSemantics().after(NilSemantics.where(List(regex), regex = true))

  def flowCodes(cpg: Cpg, sourceName: String = "source", sinkName: String = "sink")(implicit
    context: EngineContext
  ): List[List[String]] = {
    cpg.call
      .nameExact(sinkName)
      .reachableByFlows(cpg.identifier.nameExact(sourceName))
      .l
      .map(path => path.resultPairs().map(_._1))
      .distinct
      .sortBy(_.mkString("\u0000"))
  }

  def reachableByCodes(cpg: Cpg, sourceName: String = "source", sinkName: String = "sink")(implicit
    context: EngineContext
  ): List[String] = {
    implicit val resolver: ICallResolver = NoResolve
    cpg.call
      .nameExact(sinkName)
      .reachableBy(cpg.identifier.nameExact(sourceName))
      .l
      .map(node => s"${node.label}:${node.code}")
      .filter(_.nonEmpty)
      .distinct
      .sorted
  }

}
