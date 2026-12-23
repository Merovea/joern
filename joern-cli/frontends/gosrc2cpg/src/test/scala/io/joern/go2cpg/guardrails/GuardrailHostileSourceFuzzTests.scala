package io.joern.go2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.go2cpg.testfixtures.GoCodeToCpgSuite
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends GoCodeToCpgSuite() {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.go"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("gosrc2cpg", handleInput)
    }

  }

}
