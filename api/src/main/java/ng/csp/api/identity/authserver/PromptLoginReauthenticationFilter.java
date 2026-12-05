package ng.csp.api.identity.authserver;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.util.Arrays;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Makes the embedded authorization server honour {@code prompt=login} on the authorization
 * endpoint, so every console sign-in demands the password — including the sign-in after a
 * refresh, when the console's in-memory tokens are gone but the server session is still alive.
 *
 * <p>Spring Authorization Server itself does not interpret {@code prompt}: its authorization-code
 * request provider only checks that the principal behind the request is authenticated, and if
 * the server session cookie is still alive it mints a code without asking anything. The console
 * already sends {@code prompt=login} on every sign-in (see {@code src/api/oidc.ts}), but until
 * this filter that parameter was silently ignored, and "Continue to sign in" sailed straight back
 * in after a refresh or an idle expiry.
 *
 * <p>How it works: on a {@code GET /oauth2/authorize} carrying {@code prompt=login}, the filter
 * compares the request's {@code state} with the state of the authorize attempt whose password
 * login already happened, kept in the session. A fresh attempt — a new {@code state} on every
 * sign-in — has its server-side authentication dropped: the {@code SecurityContext} is removed
 * from the session and the holder, and the attempt's state is remembered. The endpoint then sees
 * an unauthenticated principal and sends the browser to {@code /login} as usual; after the
 * password login, Spring redirects back to the saved authorize request, whose state now matches
 * the remembered one, so the code is issued. The remembered state is single-use: it is consumed
 * on that replay, so replaying the same authorize URL later cannot mint another code without a
 * password.
 *
 * <p>The session itself is kept, not invalidated: the login entry point stores the authorize
 * request in it, and invalidating would lose both that and the remembered state. Only the
 * authentication is dropped. Sign-out is untouched — RP-initiated logout still ends the server
 * session as before.
 */
public class PromptLoginReauthenticationFilter extends OncePerRequestFilter {

  /** Session attribute holding the {@code state} of the authorize attempt already re-authenticated. */
  static final String REAUTHENTICATED_STATE_ATTRIBUTE = "csp.prompt-login.reauthenticated-state";

  private static final String AUTHORIZATION_ENDPOINT_PATH = "/oauth2/authorize";

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    if (requiresReauthentication(request)) {
      HttpSession session = request.getSession(true);
      String state = request.getParameter("state");
      if (state.equals(session.getAttribute(REAUTHENTICATED_STATE_ATTRIBUTE))) {
        // This is the saved authorize request replayed after the password login it
        // triggered: the re-authentication for this attempt already happened.
        // Single-use, so the same authorize URL cannot be replayed later for
        // another code — consume it before the code is issued.
        session.removeAttribute(REAUTHENTICATED_STATE_ATTRIBUTE);
      } else {
        // A fresh authorize attempt against a possibly stale server session:
        // drop the authentication so the endpoint sends the browser to /login,
        // and remember this attempt so the login that follows is recognised.
        session.removeAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY);
        SecurityContextHolder.clearContext();
        session.setAttribute(REAUTHENTICATED_STATE_ATTRIBUTE, state);
      }
    }
    chain.doFilter(request, response);
  }

  /**
   * Only a {@code GET} to the authorization endpoint that asks for a login and carries the
   * {@code state} every console sign-in generates. Anything else — including an authorize request
   * without {@code prompt=login} — passes through exactly as before.
   */
  private static boolean requiresReauthentication(HttpServletRequest request) {
    if (!"GET".equals(request.getMethod())) {
      return false;
    }
    if (!request.getRequestURI().endsWith(AUTHORIZATION_ENDPOINT_PATH)) {
      return false;
    }
    String state = request.getParameter("state");
    if (state == null || state.isBlank()) {
      return false;
    }
    String prompt = request.getParameter("prompt");
    if (prompt == null || prompt.isBlank()) {
      return false;
    }
    return Arrays.stream(prompt.split("\\s+")).anyMatch("login"::equals);
  }
}
