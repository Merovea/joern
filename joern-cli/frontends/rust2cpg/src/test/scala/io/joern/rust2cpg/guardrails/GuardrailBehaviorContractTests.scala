package io.joern.rust2cpg.guardrails

import io.joern.rust2cpg.testfixtures.Rust2CpgSuite
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.shiftleft.semanticcpg.language.*

class GuardrailBehaviorContractTests
    extends Rust2CpgSuite(noResolveCfg = true, ignoredFilesRegex = ".*(?:rustc_info\\.json|Cargo\\.lock)") {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val input     = BehaviorSnapshotSupport.source("rust2cpg")
      val cargoToml =
        """
          |[package]
          |name = "rust2cpgtest"
          |version = "0.1.0"
          |edition = "2021"
          |
          |[lib]
          |path = "lib.rs"
          |""".stripMargin
      val cpg = code(input, "lib.rs").moreCode(cargoToml, "Cargo.toml")
      BehaviorSnapshotSupport.verify("rust2cpg", cpg)
    }

  }

}
