package ng.csp.api.web;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpMethod;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * Forwards React SPA routes to {@code /index.html} when the frontend bundle is packaged inside
 * {@code classpath:/static/}.
 *
 * <p>The rule is general on purpose: the SPA owns every route whose first segment is not a
 * backend namespace, so a new screen works on a direct load without this list being edited.
 * The /demo/outbox 404 happened because the old rule named the prefixes it knew ({@code /m},
 * {@code /console}, {@code /claim}, {@code /beneficiaries}) and {@code /demo} was not one of
 * them — and the same gap hid every {@code /admin} deep link and {@code /benefit-cases/new}.
 *
 * <p>What stays out, and why:
 *
 * <ul>
 *   <li>{@code v1} and {@code v[0-9]+} — the API. A more specific controller owns every
 *       {@code /v1/…} route, and an unknown {@code /v1/…} path must keep its quiet 404 JSON,
 *       not the SPA. ({@code v[0-9]+} also keeps {@code /v3/api-docs} out.)
 *   <li>{@code oauth2}, {@code login}, {@code logout} — the authorization server and its
 *       sign-in page.
 *   <li>{@code actuator} — health and info.
 *   <li>{@code swagger-ui} — the API docs.
 *   <li>{@code assets} — the hashed bundle files. A missing one must keep the quiet 404 from
 *       the static resource handler, not the SPA.
 *   <li>{@code error} — Spring's error dispatch.
 * </ul>
 *
 * <p>A first segment with a dot is out too, so {@code /.well-known/…} never matches — and a
 * file-like tail (a dot anywhere past the first segment) is refused below with the same quiet
 * 404 the resource handler gives a missing asset. This mirrors the page-load permit in
 * {@code SecurityConfig}, which lets the same set of GETs through without a token; the two
 * lists must agree, or a route loads for one and 401s or 404s for the other.
 */
@Controller
public class SpaFallbackController {

  private static final boolean BUNDLED = new ClassPathResource("static/index.html").exists();

  /**
   * First segment of a page route: anything that is not a backend namespace and not a file.
   * Each name is anchored to the whole segment, so {@code /v10/…} is out but {@code /v10x/…} —
   * not a real namespace — would still be a page.
   */
  private static final String PAGE_SEGMENT =
      "(?!v1$|v[0-9]+$|oauth2$|actuator$|swagger-ui$|assets$|login$|logout$|error$)[^.]+";

  @GetMapping("/")
  public String root() {
    return BUNDLED ? "forward:/index.html" : "redirect:/swagger-ui.html";
  }

  @GetMapping({"/{page:" + PAGE_SEGMENT + "}", "/{first:" + PAGE_SEGMENT + "}/{*rest}"})
  public String spaRoutes(
      @PathVariable(required = false) String rest, HttpServletRequest request)
      throws NoResourceFoundException {
    if (rest != null && rest.contains(".")) {
      // A file-like tail under a page prefix — a stale hashed asset, a mistyped file path.
      // Not a page: answer the same quiet 404 the static resource handler gives a missing
      // asset, instead of serving the SPA with a 200.
      throw new NoResourceFoundException(HttpMethod.GET, request.getRequestURI(), rest);
    }
    return BUNDLED ? "forward:/index.html" : "redirect:/swagger-ui.html";
  }
}
