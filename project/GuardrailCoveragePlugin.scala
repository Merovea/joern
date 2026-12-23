import sbt.*
import sbt.Keys.*

object GuardrailCoveragePlugin extends AutoPlugin {

  override def trigger: PluginTrigger = allRequirements

  override lazy val projectSettings: Seq[Def.Setting[?]] = Seq(
    Test / envVars := Def.uncached {
      val base = (Test / envVars).value
      (sys.env.get("JOERN_JACOCO_AGENT"), sys.env.get("JOERN_JACOCO_EXEC")) match {
        case (Some(agent), Some(exec)) =>
          val option = s"-javaagent:$agent=destfile=$exec,append=true,dumponexit=true"
          val value = base.get("JAVA_TOOL_OPTIONS").fold(option)(existing => s"$existing $option")
          base + ("JAVA_TOOL_OPTIONS" -> value)
        case _ =>
          base
      }
    }
  )

}
