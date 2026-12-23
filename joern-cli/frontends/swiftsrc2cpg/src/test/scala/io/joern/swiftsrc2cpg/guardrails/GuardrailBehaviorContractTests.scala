package io.joern.swiftsrc2cpg.guardrails

import io.joern.swiftsrc2cpg.testfixtures.SwiftSrc2CpgSuite
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests extends SwiftSrc2CpgSuite() {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input = BehaviorSnapshotSupport.source("swiftsrc2cpg")
      val cpg   = code(input, "swiftsrc2cpg.swift")
      BehaviorSnapshotSupport.verify("swiftsrc2cpg", cpg)
    }

  }

}
