import org.springframework.web.bind.annotation.RequestParam;

class SpelController {
  Object parser;

  public void evaluate(@RequestParam String expression) {
    parser.parseExpression(expression);
  }
}
