package io.joern.rubysrc2cpg.guardrails

import io.joern.rubysrc2cpg.testfixtures.RubyCode2CpgFixture
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends RubyCode2CpgFixture() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("rubysrc2cpg")
      val cpg   = code(input, "rubysrc2cpg.rb")
      BehaviorSnapshotSupport.verify("rubysrc2cpg", cpg)
    }

  }

}
