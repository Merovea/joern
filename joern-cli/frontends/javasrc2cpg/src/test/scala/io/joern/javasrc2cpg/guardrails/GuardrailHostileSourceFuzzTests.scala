package io.joern.javasrc2cpg.guardrails

import io.joern.x2cpg.guardrails.GuardrailFuzzSupport
import io.joern.javasrc2cpg.testfixtures.JavaSrcCode2CpgFixture
import io.shiftleft.codepropertygraph.generated.Cpg

import scala.util.Try

class GuardrailHostileSourceFuzzTests extends JavaSrcCode2CpgFixture(withOssDataflow = true) {

  def handleInput(input: String): Try[Cpg] = Try(code(input, "GuardrailFuzzInput.java"))

  "GuardrailHostileSourceFuzzTests" should {

    "run valid and hostile fuzz inputs without escaping failures" in {
      GuardrailFuzzSupport.runSourceTarget("javasrc2cpg", handleInput)
    }

  }

}
