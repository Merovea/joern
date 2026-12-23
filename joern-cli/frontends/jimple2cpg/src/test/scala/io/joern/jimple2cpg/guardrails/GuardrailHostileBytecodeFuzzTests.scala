package io.joern.jimple2cpg.guardrails

import io.joern.jimple2cpg.{Config, Jimple2Cpg}
import io.joern.x2cpg.guardrails.{GuardrailFuzzSupport, GuardrailRepoRoot}
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.semanticcpg.utils.FileUtil
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.nio.file.Files
import scala.util.Try

class GuardrailHostileBytecodeFuzzTests extends AnyWordSpec with Matchers {

  def handleBytecode(bytes: Array[Byte]): Try[Cpg] = {
    val dir       = Files.createTempDirectory("guardrail-jimple-")
    val extension = if (bytes.length >= 2 && bytes(0) == 'P'.toByte && bytes(1) == 'K'.toByte) ".jar" else ".class"
    val input     = dir.resolve("GuardrailInput" + extension)
    try {
      Files.write(input, bytes)
      new Jimple2Cpg().createCpg(Config().withInputPath(input.toString))
    } finally FileUtil.delete(dir)
  }

  "GuardrailHostileBytecodeFuzzTests" should {

    "fuzz malformed bytecode and validate baseline artifacts" in {
      val root         = GuardrailRepoRoot.resolve()
      val target       = GuardrailFuzzSupport.target("jimple2cpg")
      val baselineData = target.validBaseline.map(resource => Files.readAllBytes(root.resolve(resource)))
      GuardrailFuzzSupport.runBytecodeTarget("jimple2cpg", baselineData, handleBytecode)
    }

  }

}
