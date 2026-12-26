package io.joern.rust2cpg.guardrails

import io.joern.dataflowengineoss.DefaultSemantics
import io.joern.dataflowengineoss.guardrails.DataflowSnapshotSupport
import io.joern.dataflowengineoss.queryengine.EngineContext
import io.joern.dataflowengineoss.semanticsloader.Semantics
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport.{ProjectObservations, SemanticsObservation}
import io.joern.rust2cpg.Config
import io.joern.rust2cpg.testfixtures.RustDefaultTestCpg
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

class GuardrailBehaviorContractTests extends AnyWordSpec with Matchers {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val projectValue = BehaviorSnapshotSupport.project("rust2cpg")
      val ignoredRegex = BehaviorSnapshotSupport.ignoredFilesRegex(projectValue)
      val config       = Config()
        .withNoResolveCfg(true)
        .withExpandProcMacros(true)
        .withIgnoredFilesRegex(ignoredRegex + "|.*(?:rustc_info\\.json|Cargo\\.lock)")
      val defaultSemantics = DefaultSemantics()
      val semantics        = DataflowSnapshotSupport.semantics(projectValue.semantics.regex)
      def createCpg(semanticsValue: Semantics): RustDefaultTestCpg =
        BehaviorSnapshotSupport.withProjectFiles(
          new RustDefaultTestCpg().withConfig(config).withOssDataflow(true).withSemantics(semanticsValue),
          projectValue
        )

      val defaultCpg   = createCpg(defaultSemantics)
      val semanticsCpg = createCpg(semantics)
      try {
        val defaultContext        = EngineContext(defaultSemantics)
        val customContext         = EngineContext(semantics)
        val flows                 = DataflowSnapshotSupport.flowCodes(defaultCpg, "source", "sink")(defaultContext)
        val defaultSanitizedFlows =
          DataflowSnapshotSupport.flowCodes(defaultCpg, "source", "sinkSanitized")(defaultContext)
        val reachableBy = DataflowSnapshotSupport.reachableByCodes(defaultCpg, "source", "sink")(defaultContext)
        val customSanitizedFlows =
          DataflowSnapshotSupport.flowCodes(semanticsCpg, "source", "sinkSanitized")(customContext)
        val customDirectFlows = DataflowSnapshotSupport.flowCodes(semanticsCpg, "source", "sink")(customContext)
        val errorObservation  = BehaviorSnapshotSupport.captureErrorInput(
          projectValue,
          () => {
            val errorCpg = new RustDefaultTestCpg().withConfig(config)
            errorCpg.moreCode(projectValue.errorInput.content, projectValue.errorInput.path)
            errorCpg
          }
        )
        val semanticsObservation = SemanticsObservation(
          defaultFlows = defaultSanitizedFlows,
          directFlows = customDirectFlows,
          flows = customSanitizedFlows,
          regex = projectValue.semantics.regex
        )
        val observations = ProjectObservations(flows, reachableBy, semanticsObservation, errorObservation)
        BehaviorSnapshotSupport.verify("rust2cpg", defaultCpg, observations)
      } finally {
        defaultCpg.close()
        semanticsCpg.close()
      }
    }

  }

}
