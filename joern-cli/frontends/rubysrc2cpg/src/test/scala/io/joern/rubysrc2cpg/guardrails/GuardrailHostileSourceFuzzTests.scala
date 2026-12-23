package io.joern.rubysrc2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.rubysrc2cpg.testfixtures.RubyCode2CpgFixture
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends RubyCode2CpgFixture() {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.rb"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("rubysrc2cpg", handleInput)
    }

  }

}
