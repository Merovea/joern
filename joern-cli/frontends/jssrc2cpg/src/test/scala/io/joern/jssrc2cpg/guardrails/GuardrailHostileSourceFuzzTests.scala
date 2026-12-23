package io.joern.jssrc2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.jssrc2cpg.testfixtures.JsSrc2CpgSuite
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends JsSrc2CpgSuite() {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.js"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("jssrc2cpg", handleInput)
    }

  }

}
