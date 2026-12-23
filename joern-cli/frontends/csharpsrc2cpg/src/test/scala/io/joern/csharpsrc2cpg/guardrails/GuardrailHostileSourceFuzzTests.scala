package io.joern.csharpsrc2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.csharpsrc2cpg.testfixtures.CSharpCode2CpgFixture
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends CSharpCode2CpgFixture() {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.cs"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("csharpsrc2cpg", handleInput)
    }

  }

}
