package io.joern.javasrc2cpg.guardrails

import io.joern.javasrc2cpg.testfixtures.JavaSrcCode2CpgFixture
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*
import io.joern.dataflowengineoss.guardrails.DataflowSnapshotSupport
import io.joern.dataflowengineoss.queryengine.EngineContext
import io.shiftleft.semanticcpg.language.{ICallResolver, NoResolve}

class GuardrailBehaviorContractTests extends JavaSrcCode2CpgFixture(withOssDataflow = true) {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input                            = BehaviorSnapshotSupport.source("javasrc2cpg")
      val cpg                              = code(input, "javasrc2cpg.java")
      implicit val resolver: ICallResolver = NoResolve
      implicit val context: EngineContext  = EngineContext()
      BehaviorSnapshotSupport.verify("javasrc2cpg", cpg, DataflowSnapshotSupport.flowCodes(cpg))
    }

  }

}
