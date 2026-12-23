package io.joern.kotlin2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.kotlin2cpg.testfixtures.KotlinCode2CpgFixture
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends KotlinCode2CpgFixture() {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.kt"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("kotlin2cpg", handleInput)
    }

  }

}
