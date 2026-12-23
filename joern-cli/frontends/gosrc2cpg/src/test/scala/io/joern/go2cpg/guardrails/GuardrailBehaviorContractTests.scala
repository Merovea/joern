package io.joern.go2cpg.guardrails

import io.joern.go2cpg.testfixtures.GoCodeToCpgSuite
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends GoCodeToCpgSuite() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("gosrc2cpg")
      val cpg   = code(input, "gosrc2cpg.go")
      BehaviorSnapshotSupport.verify("gosrc2cpg", cpg)
    }

  }

}
