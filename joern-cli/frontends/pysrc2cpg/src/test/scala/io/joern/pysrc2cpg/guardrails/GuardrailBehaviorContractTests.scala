package io.joern.pysrc2cpg.guardrails

import io.joern.dataflowengineoss.DefaultSemantics
import io.joern.dataflowengineoss.guardrails.DataflowSnapshotSupport
import io.joern.dataflowengineoss.queryengine.EngineContext
import io.joern.dataflowengineoss.semanticsloader.Semantics
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport
import io.joern.x2cpg.guardrails.BehaviorSnapshotSupport.{ProjectObservations, SemanticsObservation}
import io.joern.pysrc2cpg.Py2CpgOnFileSystemConfig
import io.joern.pysrc2cpg.testfixtures.PySrcTestCpg
import io.joern.x2cpg.ValidationMode
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

class GuardrailBehaviorContractTests extends AnyWordSpec with Matchers {

  "GuardrailBehaviorContractTests" should {

    "guardrail behavior snapshot" in {
      val projectValue = BehaviorSnapshotSupport.project("pysrc2cpg")
      val ignoredRegex = BehaviorSnapshotSupport.ignoredFilesRegex(projectValue)
      val config       = Py2CpgOnFileSystemConfig()
        .withSchemaValidation(ValidationMode.Enabled)
        .withDisableFileContent(false)
        .withIgnoredFilesRegex(ignoredRegex)
      val defaultSemantics = DefaultSemantics()
      val semantics        = DataflowSnapshotSupport.semantics(projectValue.semantics.regex)
      def createCpg(semanticsValue: Semantics): PySrcTestCpg =
        BehaviorSnapshotSupport.withProjectFiles(
          new PySrcTestCpg(ValidationMode.Enabled, true)
            .withConfig(config)
            .withOssDataflow(true)
            .withSemantics(semanticsValue)
            .withPostProcessingPasses(true),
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
            val errorCpg = new PySrcTestCpg(ValidationMode.Enabled, true).withConfig(config)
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
        BehaviorSnapshotSupport.verify("pysrc2cpg", defaultCpg, observations)
      } finally {
        defaultCpg.close()
        semanticsCpg.close()
      }
    }

  }

}
