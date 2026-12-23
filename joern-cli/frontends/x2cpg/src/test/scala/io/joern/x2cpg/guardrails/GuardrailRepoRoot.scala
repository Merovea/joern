package io.joern.x2cpg.guardrails

import java.nio.file.{Files, Path, Paths}

object GuardrailRepoRoot {

  def resolve(): Path = {
    sys.env.get("JOERN_REPO_ROOT").map(Paths.get(_)).getOrElse {
      var current = Paths.get("").toAbsolutePath
      while (current != null && !Files.exists(current.resolve("guardrails/inventory.json"))) {
        current = current.getParent
      }
      if (current == null) {
        throw new IllegalStateException("repository root marker guardrails/inventory.json not found")
      }
      current
    }
  }

}
