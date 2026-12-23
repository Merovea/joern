package io.joern.pysrc2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.pysrc2cpg.testfixtures.PySrc2CpgFixture
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends PySrc2CpgFixture() {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.py"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("pysrc2cpg", handleInput)
    }

  }

}
