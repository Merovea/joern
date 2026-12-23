package io.shiftleft.semanticcpg.contract

import io.shiftleft.codepropertygraph.generated.{EdgeTypes, Languages, NodeTypes, Operators, PropertyNames}
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path, Paths}
import scala.jdk.CollectionConverters.*

object CpgSchemaContractTests {

  def repoRoot(): Path = {
    val explicit = sys.env.get("JOERN_REPO_ROOT").map(Paths.get(_))
    explicit.getOrElse {
      var current = Paths.get("").toAbsolutePath
      while (current != null && !Files.exists(current.resolve("guardrails/inventory.json"))) {
        current = current.getParent
      }
      if (current == null) throw new IllegalStateException("repository root marker guardrails/inventory.json not found")
      current
    }
  }

  private def sorted(values: java.util.Set[String]): List[String] = values.asScala.toList.sorted

  def cpgVersion(root: Path): String = {
    val build   = Files.readString(root.resolve("build.sbt"), StandardCharsets.UTF_8)
    val pattern = """val cpgVersion\s*=\s*"([^"]+)" """.trim.r
    pattern.findFirstMatchIn(build).map(_.group(1)).getOrElse {
      throw new IllegalStateException("build.sbt is missing val cpgVersion")
    }
  }

  def contract(root: Path): ujson.Value = ujson.Obj(
    "version"    -> 1,
    "cpgVersion" -> cpgVersion(root),
    "nodeTypes"  -> sorted(NodeTypes.ALL),
    "edgeTypes"  -> sorted(EdgeTypes.ALL),
    "properties" -> sorted(PropertyNames.All),
    "languages"  -> sorted(Languages.ALL),
    "operators"  -> sorted(Operators.ALL)
  )
}

class CpgSchemaContractTests extends AnyWordSpec with Matchers {

  import CpgSchemaContractTests.*

  "the CPG schema contract" should {

    "match the committed schema vocabulary" in {
      val root         = repoRoot()
      val contractDir  = root.resolve("guardrails/contracts")
      val contractPath = contractDir.resolve("cpg-schema.json")
      val actual       = contract(root)
      if (sys.env.get("UPDATE_CONTRACT").contains("1")) {
        Files.createDirectories(contractDir)
        val rendered = ujson.write(actual, indent = 2) + "\n"
        Files.writeString(contractPath, rendered, StandardCharsets.UTF_8)
      }
      Files.exists(contractPath) shouldBe true
      val committed = ujson.read(Files.readString(contractPath, StandardCharsets.UTF_8))
      committed shouldBe actual
    }
  }
}
