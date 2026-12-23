package io.joern.rust2cpg.guardrails

import io.joern.rust2cpg.testfixtures.Rust2CpgSuite
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends Rust2CpgSuite() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("rust2cpg")
      val cpg   = code(input, "src/lib.rs")
      BehaviorSnapshotSupport.verify("rust2cpg", cpg)
    }

  }

}
