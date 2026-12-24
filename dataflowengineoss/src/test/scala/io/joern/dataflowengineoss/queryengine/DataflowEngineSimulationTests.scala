package io.joern.dataflowengineoss.queryengine

import io.joern.dataflowengineoss.DefaultSemantics
import io.joern.dataflowengineoss.passes.reachingdef.EdgeValidator
import io.joern.dataflowengineoss.semanticsloader.Semantics
import io.joern.x2cpg.guardrails.{GuardrailRepoRoot, GuardrailRuntimeReport}
import io.shiftleft.codepropertygraph.generated.nodes.{AstNode, Call, Identifier, NewCall, NewIdentifier}
import io.shiftleft.codepropertygraph.generated.{Cpg, DiffGraphBuilder, EdgeTypes}
import io.shiftleft.semanticcpg.language.*
import io.shiftleft.semanticcpg.testing.MockCpg
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.nio.charset.StandardCharsets
import java.nio.file.Files
import scala.collection.mutable
import scala.util.{Failure, Try}

object DataflowEngineSimulationTests {

  final class VirtualClock(initial: Long) {
    private var current: Long   = initial
    def nowMillis: Long         = current
    def advance(by: Long): Unit = { current += by }
  }

  final class DeterministicScheduler(clock: VirtualClock, seed: Int, jump: Boolean) extends TaskExecutionScheduler {
    private final case class Pending(readyAt: Long, order: Int, task: TaskSolver)
    private val queued         = mutable.ArrayBuffer.empty[Pending]
    private val executedOrders = mutable.ArrayBuffer.empty[Int]
    private var nextOrder      = 0
    private var submitted      = 0
    private var executed       = 0
    var shutdownCalled         = false

    override def submit(task: TaskSolver): Unit = {
      val readyAt = clock.nowMillis + (1L + nextOrder.toLong * 3L)
      queued.append(Pending(readyAt, nextOrder, task))
      nextOrder += 1
      submitted += 1
    }

    override def take(): Try[TaskSummary] = {
      if (queued.isEmpty) Failure(new NoSuchElementException("no queued task"))
      else {
        clock.advance(if (jump) 11L else 3L)
        if (jump) clock.advance((((seed % 5) + 1) * 5).toLong)
        val ready         = queued.filter(_.readyAt <= clock.nowMillis)
        val selectedIndex =
          if (ready.nonEmpty) {
            val highestOrder = ready.map(_.order).max
            queued.indexWhere(_.order == highestOrder)
          } else {
            queued.indices.minBy(index => (queued(index).readyAt, queued(index).order))
          }
        val pending = queued.remove(selectedIndex)
        executed += 1
        executedOrders += pending.order
        Try(pending.task.call())
      }
    }

    override def shutdown(): Unit = { shutdownCalled = true }

    def submittedCount: Int      = submitted
    def executedCount: Int       = executed
    def queuedCount: Int         = queued.size
    def executedOrder: List[Int] = executedOrders.toList
  }

  def graph(): Cpg = MockCpg()
    .withMetaData()
    .withMethod("guardrailMain")
    .withCustom { (diffGraph: DiffGraphBuilder, cpg) =>
      val method  = cpg.method.nameExact("guardrailMain").head
      val sourceA = NewIdentifier().name("sourceA").code("sourceA").order(1).argumentIndex(1)
      val sourceB = NewIdentifier().name("sourceB").code("sourceB").order(2).argumentIndex(1)
      val sinkOne = NewCall().name("sinkOne").code("sinkOne(sourceA)").methodFullName("sinkOne").order(3)
      val sinkTwo = NewCall().name("sinkTwo").code("sinkTwo(sourceB)").methodFullName("sinkTwo").order(4)
      diffGraph.addNode(sourceA)
      diffGraph.addNode(sourceB)
      diffGraph.addNode(sinkOne)
      diffGraph.addNode(sinkTwo)
      diffGraph.addEdge(method, sourceA, EdgeTypes.AST)
      diffGraph.addEdge(method, sourceB, EdgeTypes.AST)
      diffGraph.addEdge(method, sinkOne, EdgeTypes.AST)
      diffGraph.addEdge(method, sinkTwo, EdgeTypes.AST)
      List(sinkOne, sinkTwo).foreach { sink =>
        List(sourceA, sourceB).foreach(source => diffGraph.addEdge(source, sink, EdgeTypes.REACHING_DEF))
      }
    }
    .cpg

  def nodeLabel(node: AstNode): String = node match {
    case call: Call             => s"call:${call.name}"
    case identifier: Identifier => s"identifier:${identifier.name}"
    case other                  => other.label
  }

  def normalizedFlows(entries: List[TableEntry]): List[List[String]] =
    entries
      .map(entry => entry.path.map(element => nodeLabel(element.node)).toList)
      .distinct
      .sortBy(_.mkString("\u0000"))

  def seeds(root: java.nio.file.Path): List[Int] = {
    val config = ujson.read(Files.readString(root.resolve("guardrails/dst/config.json"), StandardCharsets.UTF_8))
    val key    = if (sys.env.get("GUARDRAILS_DST_NIGHTLY").contains("1")) "nightlySeeds" else "seeds"
    config(key).arr.map(_.num.toInt).toList
  }

  val expectedFlows: List[List[String]] = List(
    List("identifier:sourceA", "call:sinkOne"),
    List("identifier:sourceA", "call:sinkTwo"),
    List("identifier:sourceB", "call:sinkOne"),
    List("identifier:sourceB", "call:sinkTwo")
  )

  val scenarioId: String           = "dataflow-engine-scheduler"
  val executedRules: List[String]  = List("flow-equals-baseline", "no-lost-tasks", "all-cpg-closed")
  val executedFaults: List[String] = List("clock-jump", "reverse-order")

}

class DataflowEngineSimulationTests extends AnyWordSpec with Matchers {

  import DataflowEngineSimulationTests.*

  "DataflowEngineSimulationTests" should {

    "dataflow-engine-scheduler keep flows invariant across seeds, ordering and clock jumps" in {
      val root     = GuardrailRepoRoot.resolve()
      val allSeeds = seeds(root)
      allSeeds should not be empty
      allSeeds.foreach { seed =>
        val outcomes = List(false, true).map { jump =>
          val cpg = graph()
          try {
            implicit val semantics: Semantics = DefaultSemantics()
            val sourceA                       = cpg.identifier.nameExact("sourceA").head
            val sourceB                       = cpg.identifier.nameExact("sourceB").head
            val sinkOne                       = cpg.call.nameExact("sinkOne").head
            val sinkTwo                       = cpg.call.nameExact("sinkTwo").head
            EdgeValidator.isValidEdge(sinkOne, sourceA) shouldBe true
            EdgeValidator.isValidEdge(sinkOne, sourceB) shouldBe true
            EdgeValidator.isValidEdge(sinkTwo, sourceA) shouldBe true
            EdgeValidator.isValidEdge(sinkTwo, sourceB) shouldBe true
            val sinks     = if (seed % 2 == 0) List(sinkOne, sinkTwo) else List(sinkTwo, sinkOne)
            val sources   = if (seed % 3 == 0) List(sourceB, sourceA) else List(sourceA, sourceB)
            val clock     = new VirtualClock(1000L + seed)
            val scheduler = new DeterministicScheduler(clock, seed, jump)
            val engine    = new Engine(EngineContext(), scheduler, () => clock.nowMillis)
            val entries   =
              try engine.backwards(sinks, sources)
              finally {
                engine.shutdown()
              }
            scheduler.shutdownCalled shouldBe true
            scheduler.submittedCount shouldBe 2
            scheduler.executedCount shouldBe 2
            scheduler.queuedCount shouldBe 0
            (normalizedFlows(entries), scheduler.executedOrder, clock.nowMillis)
          } finally cpg.close()
        }
        val noJump = outcomes.head
        val jump   = outcomes.last
        noJump._1 shouldBe expectedFlows
        jump._1 shouldBe expectedFlows
        noJump._2 shouldBe List(0, 1)
        jump._2 shouldBe List(1, 0)
        jump._3 should be > noJump._3
      }
      val mode = if (sys.env.get("GUARDRAILS_DST_NIGHTLY").contains("1")) "nightly" else "smoke"
      GuardrailRuntimeReport.writeDst(root, scenarioId, mode, allSeeds, executedRules.sorted, executedFaults.sorted)
    }

  }

}
