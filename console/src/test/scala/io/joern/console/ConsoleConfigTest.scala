package io.joern.console

import io.shiftleft.utils.ProjectRoot
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.nio.file.{Files, Paths}

class ConsoleConfigTest extends AnyWordSpec with Matchers {
  "An InstallConfig" should {
    "set the rootPath to directory containing `.installation_root` by default" in {
      val config = new InstallConfig(environment = Map.empty)
      config.rootPath.normalize() shouldBe ProjectRoot.find.toAbsolutePath().normalize()
    }

    "set the rootPath to SHIFTLEFT_OCULAR_INSTALL_DIR if it is defined" in {
      val config = new InstallConfig(environment = Map("SHIFTLEFT_OCULAR_INSTALL_DIR" -> "/tmp"))
      config.rootPath shouldBe Paths.get("/tmp")
    }

    "copy config with params correctly" in {
      val initialParamList    = List("param1", "param2")
      val additionalParamList = List("param3", "param4", "param5")

      val config     = new FrontendConfig(initialParamList)
      val copyConfig = config.withArgs(additionalParamList)

      withClue("should be able to copy config without mutating original") {
        copyConfig.cmdLineParams shouldBe (initialParamList ++ additionalParamList)
      }

      withClue("should be able to mutate config") {
        val moreAdditionalParams = List("param5", "param6")
        config.cmdLineParams ++= moreAdditionalParams
        config.cmdLineParams shouldBe (initialParamList ++ moreAdditionalParams)
      }
    }

    "contract config defaults" in {
      val environmentDirectory = Files.createTempDirectory("contract-config-install")
      Files.createFile(environmentDirectory.resolve(".installation_root"))
      try {
        val overrideConfig = new InstallConfig(Map("SHIFTLEFT_OCULAR_INSTALL_DIR" -> environmentDirectory.toString))
        overrideConfig.rootPath shouldBe environmentDirectory
        Files.exists(overrideConfig.rootPath.resolve(".installation_root")) shouldBe true
        val defaultConfig = new ConsoleConfig()
        defaultConfig.install should not be null
        defaultConfig.frontend should not be null
        defaultConfig.tools should not be null
        Files.exists(defaultConfig.install.rootPath.resolve(".installation_root")) shouldBe true
        val initial = FrontendConfig()
        val copied  = initial.withArgs(List("--contract-arg"))
        initial.cmdLineParams.toList should not contain "--contract-arg"
        copied.cmdLineParams.toList should contain("--contract-arg")
      } finally {
        Files.deleteIfExists(environmentDirectory.resolve(".installation_root"))
        Files.deleteIfExists(environmentDirectory)
      }
    }
  }
}
