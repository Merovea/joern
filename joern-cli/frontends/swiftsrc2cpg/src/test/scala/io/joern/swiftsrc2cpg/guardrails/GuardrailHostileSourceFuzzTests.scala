package io.joern.swiftsrc2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.swiftsrc2cpg.testfixtures.SwiftSrc2CpgSuite
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends SwiftSrc2CpgSuite() {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.swift"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("swiftsrc2cpg", handleInput)
    }

  }

}
