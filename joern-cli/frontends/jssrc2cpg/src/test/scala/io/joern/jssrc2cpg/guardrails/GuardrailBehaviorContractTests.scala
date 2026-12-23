package io.joern.jssrc2cpg.guardrails

import io.joern.jssrc2cpg.testfixtures.JsSrc2CpgSuite
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends JsSrc2CpgSuite() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("jssrc2cpg")
      val cpg   = code(input, "jssrc2cpg.js")
      BehaviorSnapshotSupport.verify("jssrc2cpg", cpg)
    }

  }

}
