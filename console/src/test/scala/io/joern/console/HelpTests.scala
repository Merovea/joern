package io.joern.console

import io.joern.console.workspacehandling.Project
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

class HelpTests extends AnyWordSpec with Matchers {
  import testing.availableWidthProvider

  "Help" should {
    "provide overview of commands as table" in {
      Help.overview(classOf[io.joern.console.Console[Project]]) should include("CPG of the active project")
    }

    "contract repl commands" in {
      val overview         = Help.overview(classOf[io.joern.console.Console[Project]])
      val expectedCommands =
        List(
          "close",
          "cpg",
          "delete",
          "exit",
          "importCode",
          "importCpg",
          "open",
          "openForInputPath",
          "project",
          "save",
          "switchWorkspace",
          "workspace"
        )
      overview should include("Welcome to the interactive help system.")
      expectedCommands.foreach { command =>
        overview.linesIterator.exists(line => line.split("\u2502").map(_.trim).contains(command)) shouldBe true
      }
    }
  }

}
