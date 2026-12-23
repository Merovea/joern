package io.joern.c2cpg.guardrails

import io.joern.c2cpg.testfixtures.C2CpgSuite
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*
import io.joern.dataflowengineoss.guardrails.DataflowSnapshotSupport
import io.joern.dataflowengineoss.queryengine.EngineContext
import io.shiftleft.semanticcpg.language.{ICallResolver, NoResolve}

class GuardrailBehaviorContractTests extends C2CpgSuite(withOssDataflow = true) {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input                            = BehaviorSnapshotSupport.source("c2cpg")
      val cpg                              = code(input, "c2cpg.c")
      implicit val resolver: ICallResolver = NoResolve
      implicit val context: EngineContext  = EngineContext()
      BehaviorSnapshotSupport.verify("c2cpg", cpg, DataflowSnapshotSupport.flowCodes(cpg))
    }

  }

}
