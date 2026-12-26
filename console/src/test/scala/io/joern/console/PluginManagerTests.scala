package io.joern.console

import io.shiftleft.semanticcpg.utils.FileUtil
import io.shiftleft.semanticcpg.utils.FileUtil.*
import io.shiftleft.utils.ProjectRoot
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.io.{ByteArrayOutputStream, PrintStream}
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Paths}
import java.util.zip.{ZipEntry, ZipOutputStream}

class PluginManagerTests extends AnyWordSpec with Matchers {

  "PluginManager::add" should {
    "not crash if file does not exist" in Fixture() { manager =>
      val testZipFileName = "console/src/test/resources/doesnotexist.zip"
      manager.add(testZipFileName)
    }

    "not crash if file isn't a valid zip" in Fixture() { manager =>
      val testZipFileName = ProjectRoot.relativise("console/src/test/resources/nonzip.zip")
      manager.add(testZipFileName)
    }

    "copy jar files in zip to plugin dir" in Fixture() { manager =>
      val testZipFileName = ProjectRoot.relativise("console/src/test/resources/test.zip")
      manager.add(testZipFileName)
      manager.pluginDir match {
        case Some(dir) =>
          dir.toFile.list().toList shouldBe List("joernext-test-foo.jar")
        case None => fail()
      }
    }

  }

  "PluginManager::rm" should {

    "not crash if name of to-be-removed plugin is incorrect" in Fixture() { manager =>
      manager.rm("somename")
    }

    "remove existing plugin" in Fixture() { manager =>
      val testZipFileName = ProjectRoot.relativise("console/src/test/resources/test.zip")
      manager.add(testZipFileName)
      manager.rm("test").map(x => Paths.get(x).fileName).toSet shouldBe Set("joernext-test-foo.jar")
      manager.listPlugins() shouldBe List()
      manager.add(testZipFileName)
      manager.rm("test").map(x => Paths.get(x).fileName).toSet shouldBe Set("joernext-test-foo.jar")
      manager.listPlugins() shouldBe List()
    }

  }

  "PluginManager contract" should {

    "contract plugin messages" in {
      FileUtil.usingTemporaryDirectory("plugin-contract-install") { installDir =>
        Files.createDirectory(installDir.resolve("lib"))
        val archive  = installDir.resolve("demo.zip")
        val jarBytes = Array[Byte](1, 2, 3)
        val zipOut   = new ZipOutputStream(Files.newOutputStream(archive))
        try {
          zipOut.putNextEntry(new ZipEntry("foo.jar"))
          zipOut.write(jarBytes)
          zipOut.closeEntry()
        } finally zipOut.close()
        val manager = new PluginManager(installDir)
        manager.add(archive.toString)
        manager.pluginDir match {
          case Some(pluginDir) => pluginDir.resolve("joernext-demo-foo.jar").toFile.exists() shouldBe true
          case None            => fail("plugin directory was not created")
        }
        manager.listPlugins() shouldBe List("demo")
        manager.rm("demo").map(path => Paths.get(path).fileName).toSet shouldBe Set("joernext-demo-foo.jar")
        manager.listPlugins() shouldBe List()

        val missingOutput = new ByteArrayOutputStream()
        scala.Console.withOut(new PrintStream(missingOutput, true, StandardCharsets.UTF_8)) {
          manager.add(installDir.resolve("missing.zip").toString)
        }
        missingOutput.toString(StandardCharsets.UTF_8) should include("does not exist")

        FileUtil.usingTemporaryDirectory("plugin-contract-no-lib") { emptyInstallDir =>
          val emptyManager = new PluginManager(emptyInstallDir)
          val emptyOutput  = new ByteArrayOutputStream()
          scala.Console.withOut(new PrintStream(emptyOutput, true, StandardCharsets.UTF_8)) {
            emptyManager.pluginDir shouldBe None
          }
          emptyOutput.toString(StandardCharsets.UTF_8) should include("does not exist")
        }
      }
    }
  }

  "PluginManager::listPlugins" should {

    "display empty plugin list if no plugins exist" in Fixture() { manager =>
      manager.listPlugins() shouldBe List()
    }

    "display plugin after adding it" in Fixture() { manager =>
      val testZipFileName = ProjectRoot.relativise("console/src/test/resources/test.zip")
      manager.add(testZipFileName)
      manager.listPlugins() shouldBe List("test")
    }
  }

}

object Fixture {

  def apply[T]()(f: PluginManager => T): T = {
    val dir = Files.createTempDirectory("pluginmantests")
    Files.createDirectory(dir / "lib")
    val result = f(new PluginManager(dir))
    FileUtil.delete(dir)
    result
  }
}
