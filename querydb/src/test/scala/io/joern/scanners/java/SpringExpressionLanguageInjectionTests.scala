package io.joern.scanners.java

import io.joern.console.scan.*
import io.joern.suites.JavaQueryTestSuite
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.codepropertygraph.generated.nodes
import io.shiftleft.semanticcpg.language.*

class SpringExpressionLanguageInjectionTests extends JavaQueryTestSuite(SpringExpressionLanguageInjection) {

  private def evidence(testCpg: Cpg): List[String] = {
    val query = queryBundle.SpelInject()
    query(testCpg)
      .flatMap(_.evidence)
      .collect { case parameter: nodes.MethodParameterIn => parameter.name }
      .toList
  }

  "the `Spring-Expression-Language-Injection` query" when {
    "flags an annotated request parameter passed to parseExpression" in {
      val testCpg = code("""
          |import org.springframework.web.bind.annotation.RequestParam;
          |class SpelController {
          |  Object parser;
          |  public void evaluate(@RequestParam String expression) {
          |    parser.parseExpression(expression);
          |  }
          |}
          |""".stripMargin)
      evidence(testCpg) shouldBe List("expression")
    }

    "ignores an unannotated parameter passed to parseExpression" in {
      val testCpg = code("""
          |class SpelController {
          |  Object parser;
          |  public void evaluate(String expression) {
          |    parser.parseExpression(expression);
          |  }
          |}
          |""".stripMargin)
      evidence(testCpg) shouldBe List()
    }

    "ignores an annotated parameter when parseExpression receives a literal" in {
      val testCpg = code("""
          |import org.springframework.web.bind.annotation.RequestParam;
          |class SpelController {
          |  Object parser;
          |  public void evaluate(@RequestParam String expression) {
          |    parser.parseExpression("literal");
          |  }
          |}
          |""".stripMargin)
      evidence(testCpg) shouldBe List()
    }
  }
}
