package ng.csp.api.web;

import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Forwards React SPA routes to {@code /index.html} when the frontend bundle is packaged inside
 * {@code classpath:/static/}.
 */
@Controller
public class SpaFallbackController {

  private static final boolean BUNDLED = new ClassPathResource("static/index.html").exists();

  @GetMapping("/")
  public String root() {
    return BUNDLED ? "forward:/index.html" : "redirect:/swagger-ui.html";
  }

  @GetMapping("/{page:^(?!v1$|login$|logout$|error$|actuator$|swagger-ui$)[^.]+$}")
  public String singleSegment() {
    return BUNDLED ? "forward:/index.html" : "redirect:/swagger-ui.html";
  }

  @GetMapping({"/m/{*rest}", "/console/{*rest}", "/claim/{*rest}", "/beneficiaries/{*rest}"})
  public String nestedRoutes() {
    return BUNDLED ? "forward:/index.html" : "redirect:/swagger-ui.html";
  }
}
