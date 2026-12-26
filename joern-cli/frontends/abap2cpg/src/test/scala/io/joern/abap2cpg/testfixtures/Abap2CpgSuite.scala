package io.joern.abap2cpg.testfixtures

import io.joern.dataflowengineoss.testfixtures.SemanticTestCpg
import io.joern.x2cpg.testfixtures.{Code2CpgFixture, DefaultTestCpg}

class Abap2CpgDefaultTestCpg extends DefaultTestCpg with Abap2CpgFrontend with SemanticTestCpg {
  override val fileSuffix: String = ".clas.abap"

  override protected def applyPasses(): Unit = {
    super.applyPasses()
    applyOssDataFlow()
  }
}

class Abap2CpgSuite extends Code2CpgFixture(() => new Abap2CpgDefaultTestCpg())
