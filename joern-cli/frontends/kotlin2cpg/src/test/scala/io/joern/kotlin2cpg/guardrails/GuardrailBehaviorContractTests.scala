package io.joern.kotlin2cpg.guardrails

import io.joern.kotlin2cpg.testfixtures.KotlinCode2CpgFixture
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends KotlinCode2CpgFixture() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("kotlin2cpg")
      val cpg   = code(input, "kotlin2cpg.kt")
      BehaviorSnapshotSupport.verify("kotlin2cpg", cpg)
    }

  }

}
