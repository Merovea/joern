package io.joern.console.workspacehandling

import io.joern.console.workspacehandling.WorkspaceProjectStatechartTests.*
import io.joern.x2cpg.guardrails.GuardrailRepoRoot
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.semanticcpg.utils.FileUtil
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import scala.collection.mutable
import scala.collection.mutable.ListBuffer

object WorkspaceProjectStatechartTests {

  final case class State(id: String, invariant: String)

  final case class Transition(event: String, from: String, to: String, action: String, result: String)

  final case class Rejected(event: String, from: String, expected: String)

  final case class Machine(
    initial: String,
    states: List[State],
    events: List[String],
    transitions: List[Transition],
    rejected: List[Rejected],
    statement: String
  )

  def parseMachine(root: Path): Machine = {
    val machine = ujson.read(
      Files.readString(root.resolve("guardrails/statecharts/workspace-project.json"), StandardCharsets.UTF_8)
    )
    Machine(
      machine("initial").str,
      machine("states").arr.map(value => State(value("id").str, value("invariant").str)).toList,
      machine("events").arr.map(value => value("id").str).toList,
      machine("transitions").arr
        .map(value =>
          Transition(value("event").str, value("from").str, value("to").str, value("action").str, value("result").str)
        )
        .toList,
      machine("rejected").arr
        .map(value => Rejected(value("event").str, value("from").str, value("expected").str))
        .toList,
      machine("concurrency")("statement").str
    )
  }

  def buildPaths(machine: Machine): List[List[Transition]] = {
    val paths          = ListBuffer.empty[List[Int]]
    val keys           = mutable.Set.empty[String]
    val maxTransitions = machine.states.length - 1

    def addPath(indices: List[Int]): Unit = {
      val key = indices.mkString(",")
      if (!keys.contains(key)) {
        keys.add(key)
        paths.append(indices)
      }
    }

    def dfs(state: String, visited: Set[String], indices: List[Int]): Unit = {
      addPath(indices)
      if (indices.length >= maxTransitions) return
      machine.transitions.zipWithIndex.foreach { case (transition, index) =>
        if (transition.from == state && !visited.contains(transition.to)) {
          dfs(transition.to, visited + transition.to, indices :+ index)
        }
      }
    }

    def shortestPath(target: String): Option[List[Int]] = {
      if (target == machine.initial) Some(Nil)
      else {
        val queue = mutable.Queue((machine.initial, List.empty[Int]))
        val seen  = mutable.Set(machine.initial)
        var found = Option.empty[List[Int]]
        while (queue.nonEmpty && found.isEmpty) {
          val (state, indices) = queue.dequeue()
          machine.transitions.zipWithIndex.foreach { case (transition, index) =>
            if (found.isEmpty && transition.from == state) {
              val next = indices :+ index
              if (transition.to == target) found = Some(next)
              else if (!seen.contains(transition.to)) {
                seen.add(transition.to)
                queue.enqueue((transition.to, next))
              }
            }
          }
        }
        found
      }
    }

    dfs(machine.initial, Set(machine.initial), Nil)
    machine.transitions.zipWithIndex.foreach { case (transition, index) =>
      shortestPath(transition.from).foreach { prefix =>
        val full = prefix :+ index
        if (!keys.contains(full.mkString(","))) addPath(full)
      }
    }
    paths.toList.map(indices => indices.map(machine.transitions))
  }

}

class WorkspaceProjectStatechartTests extends AnyWordSpec with Matchers {

  private val projectName = "guardrail-project"

  private def assertState(manager: WorkspaceManager[Project], state: Machine => String, machine: Machine): Unit = {
    val invariant = machine.states.find(_.id == state(machine)).map(_.invariant).getOrElse(fail("unknown state"))
    invariant match {
      case "absent-no-project" =>
        manager.project(projectName) shouldBe None
        manager.numberOfProjects shouldBe 0
      case "closed-no-cpg" =>
        manager.project(projectName) shouldBe defined
        manager.project(projectName).flatMap(_.cpg) shouldBe None
        manager.numberOfProjects shouldBe 1
      case "open-active-cpg" =>
        manager.project(projectName) shouldBe defined
        manager.project(projectName).flatMap(_.cpg) shouldBe defined
        manager.getActiveProject.exists(_.name == projectName) shouldBe true
        manager.numberOfProjects shouldBe 1
      case other =>
        fail(s"unsupported invariant $other")
    }
  }

  private def withWorkspace(test: WorkspaceManager[Project] => Unit): Unit = {
    FileUtil.usingTemporaryDirectory("workspace-statechart") { tempDir =>
      val workspace = tempDir.resolve("workspace")
      val inputDir  = tempDir.resolve("input")
      Files.createDirectories(inputDir)
      val manager = new WorkspaceManager[Project](workspace.toString)
      try test(manager)
      finally {
        manager.projects.foreach(project => manager.closeProject(project.name))
      }
    }
  }

  "WorkspaceManager" should {

    "follow every statechart path and satisfy invariants" in {
      val root    = GuardrailRepoRoot.resolve()
      val machine = parseMachine(root)
      val readme  = Files.readString(root.resolve("docs/guardrails/README.md"), StandardCharsets.UTF_8)
      readme should include(machine.statement)

      val paths              = buildPaths(machine)
      val coveredTransitions = mutable.Set.empty[(String, String, String)]
      FileUtil.usingTemporaryDirectory("workspace-statechart-root") { tempDir =>
        val inputDir = tempDir.resolve("input")
        Files.createDirectories(inputDir)
        paths.zipWithIndex.foreach { case (path, pathIndex) =>
          val workspace = tempDir.resolve(s"workspace-$pathIndex")
          val manager   = new WorkspaceManager[Project](workspace.toString)
          try {
            var currentState: String = machine.initial
            assertState(manager, _ => currentState, machine)
            path.zipWithIndex.foreach { case (transition, _) =>
              val result: Option[Any] = transition.action match {
                case "create" => manager.createProject(inputDir.toString, projectName)
                case "open"   => manager.openProject(projectName, _ => Some(Cpg.empty))
                case "close"  => manager.closeProject(projectName)
                case "delete" =>
                  if (currentState == "open") manager.closeProject(projectName)
                  manager.deleteProject(projectName)
                case other =>
                  fail(s"unsupported action $other")
              }
              transition.result match {
                case "some" => result shouldBe defined
                case "none" => result shouldBe None
                case other  => fail(s"unsupported result $other")
              }
              currentState = transition.to
              assertState(manager, _ => currentState, machine)
              coveredTransitions.add((transition.event, transition.from, transition.to))
            }
          } finally {
            manager.projects.foreach(project => manager.closeProject(project.name))
          }
        }
        machine.transitions.foreach { transition =>
          coveredTransitions.contains((transition.event, transition.from, transition.to)) shouldBe true
        }
      }
    }

    "treat rejected entries as no-ops from their source state" in {
      val root    = GuardrailRepoRoot.resolve()
      val machine = parseMachine(root)
      machine.rejected.foreach { rejected =>
        rejected.expected shouldBe "noop"
        rejected.from shouldBe "absent"
        withWorkspace { manager =>
          rejected.event match {
            case "open"  => manager.openProject(projectName, _ => Some(Cpg.empty)) shouldBe None
            case "close" => manager.closeProject(projectName) shouldBe None
            case other   => fail(s"unsupported rejected event $other")
          }
          manager.project(projectName) shouldBe None
          manager.numberOfProjects shouldBe 0
        }
      }
    }

  }

}
