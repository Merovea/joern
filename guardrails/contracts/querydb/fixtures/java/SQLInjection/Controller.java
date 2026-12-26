import org.springframework.web.servlet.ModelAndView;

public class Controller {
  public ModelAndView handle(String userInput) {
    String sql = "select " + userInput;
    query(sql);
    return null;
  }

  private String query(String statement) {
    return statement;
  }
}
