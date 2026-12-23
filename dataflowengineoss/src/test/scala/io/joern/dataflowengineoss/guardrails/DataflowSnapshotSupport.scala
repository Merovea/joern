package io.joern.dataflowengineoss.guardrails

import io.joern.dataflowengineoss.language.*
import io.joern.dataflowengineoss.queryengine.EngineContext
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.semanticcpg.language.*

object DataflowSnapshotSupport {

  def flowCodes(cpg: Cpg)(implicit context: EngineContext): List[List[String]] = {
    cpg.call
      .nameExact("sink")
      .reachableByFlows(cpg.identifier.nameExact("source"))
      .l
      .map(path => path.resultPairs().map(_._1))
      .distinct
      .sortBy(_.mkString("\u0000"))
  }

}
