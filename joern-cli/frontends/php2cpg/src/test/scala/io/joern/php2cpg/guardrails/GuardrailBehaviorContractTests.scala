package io.joern.php2cpg.guardrails

import io.joern.php2cpg.testfixtures.PhpCode2CpgFixture
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends PhpCode2CpgFixture() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("php2cpg")
      val cpg   = code(input, "php2cpg.php")
      BehaviorSnapshotSupport.verify("php2cpg", cpg)
    }

  }

}
