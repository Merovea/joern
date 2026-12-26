package io.joern.jssrc2cpg.testfixtures

import io.joern.dataflowengineoss.testfixtures.SemanticTestCpg
import io.joern.x2cpg.frontendspecific.jssrc2cpg.JavaScriptPostProcessing
import io.joern.x2cpg.passes.frontend.XTypeRecoveryConfig
import io.joern.x2cpg.testfixtures.DefaultTestCpg
import io.shiftleft.semanticcpg.layers.LayerCreatorContext

class JsSrcDefaultTestCpg(val fileSuffix: String) extends DefaultTestCpg with JsSrc2CpgFrontend with SemanticTestCpg {

  override protected def applyPasses(): Unit = {
    super.applyPasses()
    if (_withOssDataflow) {
      new JavaScriptPostProcessing(XTypeRecoveryConfig()).run(new LayerCreatorContext(this))
    }
    applyOssDataFlow()
  }

}
