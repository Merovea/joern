package io.joern.pysrc2cpg.guardrails

import io.joern.pysrc2cpg.testfixtures.PySrc2CpgFixture
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends PySrc2CpgFixture() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("pysrc2cpg")
      val cpg   = code(input, "pysrc2cpg.py")
      BehaviorSnapshotSupport.verify("pysrc2cpg", cpg)
    }

  }

}
