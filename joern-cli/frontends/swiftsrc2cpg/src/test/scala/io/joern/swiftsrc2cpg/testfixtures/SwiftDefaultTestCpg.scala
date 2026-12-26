package io.joern.swiftsrc2cpg.testfixtures

import io.joern.dataflowengineoss.testfixtures.SemanticTestCpg
import io.joern.x2cpg.frontendspecific.swiftsrc2cpg.SwiftPostProcessing
import io.joern.x2cpg.passes.frontend.XTypeRecoveryConfig
import io.joern.x2cpg.testfixtures.DefaultTestCpg
import io.shiftleft.semanticcpg.layers.LayerCreatorContext

class SwiftDefaultTestCpg(val fileSuffix: String)
    extends DefaultTestCpg
    with SwiftSrc2CpgFrontend
    with SemanticTestCpg {

  override protected def applyPasses(): Unit = {
    super.applyPasses()
    if (_withOssDataflow) {
      new SwiftPostProcessing(XTypeRecoveryConfig()).run(new LayerCreatorContext(this))
    }
    applyOssDataFlow()
  }
}
