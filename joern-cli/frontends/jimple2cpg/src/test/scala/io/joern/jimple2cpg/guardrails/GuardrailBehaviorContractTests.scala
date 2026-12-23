package io.joern.jimple2cpg.guardrails

import io.joern.jimple2cpg.testfixtures.JimpleCode2CpgFixture
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends JimpleCode2CpgFixture() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("jimple2cpg")
      val cpg   = code(input, "jimple2cpg.java")
      BehaviorSnapshotSupport.verify("jimple2cpg", cpg)
    }

  }

}
