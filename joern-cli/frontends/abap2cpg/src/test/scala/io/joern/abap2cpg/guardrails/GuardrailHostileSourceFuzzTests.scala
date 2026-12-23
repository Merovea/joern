package io.joern.abap2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.abap2cpg.testfixtures.Abap2CpgSuite
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends Abap2CpgSuite {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.clas.abap"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("abap2cpg", handleInput)
    }

  }

}
