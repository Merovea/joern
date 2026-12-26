package io.joern.rust2cpg.testfixtures

import io.joern.dataflowengineoss.DefaultSemantics
import io.joern.dataflowengineoss.semanticsloader.Semantics
import io.joern.rust2cpg.Config
import io.joern.x2cpg.testfixtures.Code2CpgFixture
import io.shiftleft.semanticcpg.utils.FileUtil.*

import java.nio.file.Paths

class Rust2CpgSuite(
  withPostProcessing: Boolean = false,
  noSysRoot: Boolean = false,
  noResolveCfg: Boolean = false,
  disableFileContent: Boolean = true,
  expandProcMacros: Boolean = true,
  ignoredFilesRegex: String = "",
  withOssDataflow: Boolean = false,
  semantics: Semantics = DefaultSemantics()
) extends Code2CpgFixture(() =>
      RustDefaultTestCpg()
        .withConfig(
          Config()
            .withNoSysRoot(noSysRoot)
            .withNoResolveCfg(noResolveCfg)
            .withDisableFileContent(disableFileContent)
            .withExpandProcMacros(expandProcMacros)
            .withIgnoredFilesRegex(ignoredFilesRegex)
        )
        .withOssDataflow(withOssDataflow)
        .withSemantics(semantics)
        .withPostProcessingPasses(withPostProcessing)
    ) {

  override def code(code: String): RustDefaultTestCpg = {
    super.code(code, (Paths.get("src") / "lib.rs").toString)
  }

}
