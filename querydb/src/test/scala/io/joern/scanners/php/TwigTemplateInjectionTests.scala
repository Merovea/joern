package io.joern.scanners.php

import io.joern.console.scan.*
import io.joern.suites.PHPQueryTestSuite
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.codepropertygraph.generated.nodes
import io.shiftleft.semanticcpg.language.*

class TwigTemplateInjectionTests extends PHPQueryTestSuite(TwigTemplateInjection) {

  private def evidence(testCpg: Cpg): List[String] = {
    val query = queryBundle.TwigTemplateInjection()
    query(testCpg)
      .flatMap(_.evidence)
      .collect { case call: nodes.Call => call.code }
      .toList
  }

  "the `twig-template-injection` query" when {
    "flags request input passed to Twig createTemplate" in {
      val testCpg = code("""<?php
          |class Twig {
          |  public static function createTemplate($template) {
          |    return $template;
          |  }
          |}
          |$name = $_REQUEST["name"];
          |Twig::createTemplate($name);
          |""".stripMargin)
      evidence(testCpg) shouldBe List("$_REQUEST[\"name\"]")
    }

    "ignores request input passed to a non-Twig createTemplate method" in {
      val testCpg = code("""<?php
          |class Other {
          |  public static function createTemplate($template) {
          |    return $template;
          |  }
          |}
          |$name = $_REQUEST["name"];
          |Other::createTemplate($name);
          |""".stripMargin)
      evidence(testCpg) shouldBe List()
    }

    "ignores constant input passed to Twig createTemplate" in {
      val testCpg = code("""<?php
          |class Twig {
          |  public static function createTemplate($template) {
          |    return $template;
          |  }
          |}
          |$name = "safe";
          |Twig::createTemplate($name);
          |""".stripMargin)
      evidence(testCpg) shouldBe List()
    }
  }
}
