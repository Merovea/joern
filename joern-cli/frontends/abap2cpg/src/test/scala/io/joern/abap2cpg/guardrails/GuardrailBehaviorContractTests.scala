package io.joern.abap2cpg.guardrails

import io.joern.abap2cpg.testfixtures.Abap2CpgSuite
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends Abap2CpgSuite {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("abap2cpg")
      val cpg   = code(input, "abap2cpg.clas.abap")
      BehaviorSnapshotSupport.verify("abap2cpg", cpg)
    }

  }

}
