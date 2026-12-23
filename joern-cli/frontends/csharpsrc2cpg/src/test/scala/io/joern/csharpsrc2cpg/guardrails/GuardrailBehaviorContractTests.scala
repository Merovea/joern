package io.joern.csharpsrc2cpg.guardrails

import io.joern.csharpsrc2cpg.testfixtures.CSharpCode2CpgFixture
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends CSharpCode2CpgFixture() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("csharpsrc2cpg")
      val cpg   = code(input, "csharpsrc2cpg.cs")
      BehaviorSnapshotSupport.verify("csharpsrc2cpg", cpg)
    }

  }

}
