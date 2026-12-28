package io.joern.console

import io.joern.console.workspacehandling.{Project, WorkspaceManager}
import io.joern.x2cpg.guardrails.{GuardrailRepoRoot, GuardrailRuntimeReport}
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.semanticcpg.utils.FileUtil
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}

object FaultInjectionTests {
  def scenariosFor(root: Path, testClass: String): List[ujson.Value] = {
    val manifest =
      ujson.read(Files.readString(root.resolve("guardrails/chaos/scenarios.json"), StandardCharsets.UTF_8))
    manifest("scenarios").arr.filter(scenario => scenario("providers")("scala")("testClass").str == testClass).toList
  }
}

class FaultInjectionTests extends AnyWordSpec with Matchers {

  import FaultInjectionTests.scenariosFor

  private val projectName = "fault-project"

  private def createProject(manager: WorkspaceManager[Project], inputDir: Path): Unit = {
    Files.createDirectories(inputDir)
    manager.createProject(inputDir.toString, projectName) shouldBe defined
  }

  private def handlers: Map[String, () => Unit] = Map(
    "workspace-missing-input" -> (() =>
      FileUtil.usingTemporaryDirectory("fault-workspace") { tempDir =>
        val manager = new WorkspaceManager[Project](tempDir.resolve("workspace").toString)
        manager.createProject(tempDir.resolve("missing-input").toString, projectName) shouldBe None
        manager.numberOfProjects shouldBe 0
      }
    ),
    "workspace-delete-absent" -> (() =>
      FileUtil.usingTemporaryDirectory("fault-workspace") { tempDir =>
        val manager = new WorkspaceManager[Project](tempDir.resolve("workspace").toString)
        manager.deleteProject(projectName) shouldBe None
        manager.numberOfProjects shouldBe 0
      }
    ),
    "loader-returns-none" -> (() =>
      FileUtil.usingTemporaryDirectory("fault-loader") { tempDir =>
        val inputDir = tempDir.resolve("input")
        val manager  = new WorkspaceManager[Project](tempDir.resolve("workspace").toString)
        createProject(manager, inputDir)
        manager.openProject(projectName, _ => None) shouldBe None
        manager.project(projectName).flatMap(_.cpg) shouldBe None
        manager.numberOfProjects shouldBe 1
      }
    ),
    "loader-throws-open" -> (() =>
      FileUtil.usingTemporaryDirectory("fault-loader") { tempDir =>
        val inputDir = tempDir.resolve("input")
        val manager  = new WorkspaceManager[Project](tempDir.resolve("workspace").toString)
        createProject(manager, inputDir)
        a[RuntimeException] should be thrownBy {
          manager.openProject(projectName, _ => throw new RuntimeException("guardrail loader fault"))
        }
        manager.project(projectName).flatMap(_.cpg) shouldBe None
        manager.project(projectName).exists(_.isOpen) shouldBe false
        manager.numberOfProjects shouldBe 1
      }
    ),
    "loader-deletes-project-during-open" -> (() =>
      FileUtil.usingTemporaryDirectory("fault-loader") { tempDir =>
        val inputDir = tempDir.resolve("input")
        val manager  = new WorkspaceManager[Project](tempDir.resolve("workspace").toString)
        createProject(manager, inputDir)
        var leaked = Option.empty[Cpg]
        val result = manager.openProject(
          projectName,
          _ => {
            val cpg = Cpg.empty
            leaked = Some(cpg)
            manager.deleteProject(projectName)
            Some(cpg)
          }
        )
        result shouldBe None
        manager.project(projectName) shouldBe None
        manager.numberOfProjects shouldBe 0
        leaked.foreach(_.close())
      }
    ),
    "cpg-bin-removed-before-open" -> (() =>
      FileUtil.usingTemporaryDirectory("fault-cpg") { tempDir =>
        val inputDir = tempDir.resolve("input")
        val manager  = new WorkspaceManager[Project](tempDir.resolve("workspace").toString)
        createProject(manager, inputDir)
        val projectPath = manager.project(projectName).get.path
        Files.delete(projectPath.resolve("cpg.bin"))
        manager.openProject(projectName, _ => Some(Cpg.empty)) shouldBe None
        manager.project(projectName).flatMap(_.cpg) shouldBe None
      }
    ),
    "corrupt-cpg" -> (() =>
      FileUtil.usingTemporaryDirectory("fault-cpg") { tempDir =>
        val inputDir = tempDir.resolve("input")
        val manager  = new WorkspaceManager[Project](tempDir.resolve("workspace").toString)
        createProject(manager, inputDir)
        val projectPath = manager.project(projectName).get.path
        Files.writeString(projectPath.resolve("cpg.bin"), "corrupt", StandardCharsets.UTF_8)
        manager.openProject(projectName) shouldBe None
        manager.project(projectName).flatMap(_.cpg) shouldBe None
      }
    )
  )

  "FaultInjectionTests" should {

    "select only manifest scenarios for its test class" in {
      val root = GuardrailRepoRoot.resolve()
      scenariosFor(root, "FaultInjectionTests").size shouldBe 7
      scenariosFor(root, "NoSuchTestClass") shouldBe empty
    }

    "degrade according to every workspace, loader and cpg chaos scenario" in {
      val root         = GuardrailRepoRoot.resolve()
      val ownScenarios = scenariosFor(root, "FaultInjectionTests")
      ownScenarios.size shouldBe 7
      ownScenarios.foreach { scenario =>
        val handlerId = scenario("handler").str
        val testName  = scenario("providers")("scala")("testName").str
        testName should not be empty
        scenario("dependency").str should (be("workspace") or be("loader") or be("cpg"))
        val handler = handlers.getOrElse(handlerId, fail(s"missing handler for chaos scenario $handlerId"))
        handler()
        GuardrailRuntimeReport.writeChaos(
          root,
          scenario("id").str,
          scenario("dependency").str,
          handlerId,
          scenario("providers")("scala")("testClass").str,
          testName
        )
      }
    }

  }

}
