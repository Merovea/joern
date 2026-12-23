package io.joern.c2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.c2cpg.testfixtures.C2CpgSuite
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends C2CpgSuite(withOssDataflow = true) {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.c"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("c2cpg", handleInput)
    }

  }

}
