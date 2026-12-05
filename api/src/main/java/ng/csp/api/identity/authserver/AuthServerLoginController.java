package ng.csp.api.identity.authserver;

import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.MediaType;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Minimal sign-in page for the embedded Spring Authorization Server.
 *
 * <p>Kept self-contained (plain HTML, no template engine dependency) so the auth server package can
 * be extracted later without carrying UI templates.
 *
 * <p>Console accounts are configured by the operator through the environment — see {@link
 * AuthServerProperties} — and are never listed here.
 */
@RestController
@ConditionalOnProperty(name = "csp.auth-server.enabled", havingValue = "true", matchIfMissing = true)
public class AuthServerLoginController {

  private final AuthServerProperties props;

  public AuthServerLoginController(AuthServerProperties props) {
    this.props = props;
  }

  @GetMapping(value = "/login", produces = MediaType.TEXT_HTML_VALUE)
  public String login(HttpServletRequest request) {
    var csrf = (CsrfToken) request.getAttribute(CsrfToken.class.getName());
    var csrfField =
        csrf == null
            ? ""
            : "<input type=\"hidden\" name=\""
                + escape(csrf.getParameterName())
                + "\" value=\""
                + escape(csrf.getToken())
                + "\">";
    var hasError = request.getParameter("error") != null;
    var hasLogout = request.getParameter("logout") != null;

    var banner = "";
    if (hasError) {
      banner = "<div class=\"alert err\">Incorrect username or password.</div>";
    } else if (hasLogout) {
      banner = "<div class=\"alert ok\">You have been signed out.</div>";
    }

    return """
        <!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <title>Civil Servant Protect · Console Sign In</title>
          <style>
            :root { color-scheme: light; font-family: system-ui, -apple-system, sans-serif; }
            body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #EDEBE4; color: #14181B; padding: 20px; }
            .card { width: 100%%; max-width: 420px; background: #fff; border: 1px solid #DAD8CE; border-radius: 16px; padding: 28px; box-sizing: border-box; }
            .badge { display: inline-block; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #046A38; font-weight: 700; }
            h1 { margin: 8px 0 6px; font-size: 22px; }
            p { margin: 0 0 18px; color: #5C6560; font-size: 14px; line-height: 1.5; }
            label { display: block; font-size: 12px; font-weight: 600; color: #5C6560; margin: 12px 0 6px; text-transform: uppercase; letter-spacing: .05em; }
            input[type=text], input[type=password] { width: 100%%; box-sizing: border-box; padding: 11px 12px; border: 1.5px solid #D3D1C6; border-radius: 10px; font-size: 15px; }
            input:focus { outline: none; border-color: #046A38; }
            button[type=submit] { width: 100%%; margin-top: 18px; height: 46px; border: 0; border-radius: 10px; background: #046A38; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
            button[type=submit]:hover { background: #03502A; }
            button[type=submit]:disabled { opacity: .7; cursor: default; }
            .alert { padding: 10px 12px; border-radius: 8px; font-size: 13px; margin-bottom: 12px; }
            .err { background: #FBEFEA; border: 1px solid #E2B3A3; color: #7C2B14; }
            .ok { background: #E8F1EC; border: 1px solid #A9C5B6; color: #03502A; }
            .forgot { margin: 16px 0 0; text-align: center; font-size: 13.5px; }
            .forgot a { color: #046A38; }
            /*
             * Small print, moved here from the console app's old sign-in card
             * when that card was removed: the console now sends the browser
             * straight to this page, so the two notes that lived on the card
             * — members belong at the member app, sessions end after 20 idle
             * minutes — belong here, under the form. English only: this page
             * has no locale machinery, and it is the page, not the app.
             */
            .fine { margin: 18px 0 0; padding-top: 14px; border-top: 1px solid #E7E5DC; }
            .fine p { margin: 0 0 6px; font-size: 12.5px; line-height: 1.55; color: #8A938C; }
            .fine p:last-child { margin-bottom: 0; }
            .spin { display: inline-block; width: 14px; height: 14px; border: 2px solid rgba(255,255,255,.4); border-top-color: #fff; border-radius: 50%%; animation: csp-spin .8s linear infinite; vertical-align: -2px; margin-right: 8px; }
            @keyframes csp-spin { to { transform: rotate(360deg); } }
          </style>
        </head>
        <body>
          <main class="card">
            <span class="badge">Civil Servant Protect</span>
            <h1>Sponsor console sign in</h1>
            <p>Sign in with a ministry or operations account to return to the console.</p>
            %s
            <form method="post" action="/login">
              %s
              <label for="username">Username</label>
              <input id="username" name="username" type="text" autocomplete="username" required autofocus>
              <label for="password">Password</label>
              <input id="password" name="password" type="password" autocomplete="current-password" required>
              <button type="submit">Sign in</button>
            </form>
            <p class="forgot"><a href="%s">Forgot password?</a></p>
            <div class="fine">
              <p>This is for staff who run the scheme for an employer. If you are a member of the scheme yourself, sign in at the member app with your phone number.</p>
              <p>Sessions end after 20 minutes idle.</p>
            </div>
          </main>
          <script>
            // The sign-in posts and the page turns over: disable the button
            // and show a spinner while the server answers, so a slow post
            // cannot be submitted twice and does not read as a dead click.
            document.querySelector('form').addEventListener('submit', function () {
              var b = this.querySelector('button[type=submit]');
              b.disabled = true;
              b.innerHTML = '<span class="spin"></span>Signing in\\u2026';
            });
          </script>
        </body>
        </html>
        """.formatted(banner, csrfField, escape(forgotUrl(request)));
  }

  /**
   * Where "Forgot password?" points: the console's forgot form.
   *
   * <p>The sign-in page is served by the API and the form lives in the console SPA. On a
   * deployed same-origin build they share an origin, so a relative link is right. In local
   * development the console runs on its own port (Vite) while this page is served by the API,
   * so a localhost request points at the console origin the operator configured as a redirect
   * URI instead. A misconfigured redirect URI never breaks the sign-in page: it falls back
   * to the relative link.
   */
  private String forgotUrl(HttpServletRequest request) {
    var host = request.getServerName();
    if ("localhost".equals(host) || "127.0.0.1".equals(host) || "::1".equals(host)) {
      var first = props.redirectUris().stream().findFirst().orElse(null);
      if (first != null && !first.isBlank()) {
        try {
          var origin = URI.create(first.trim());
          if (origin.getScheme() != null && origin.getAuthority() != null) {
            return origin.getScheme() + "://" + origin.getAuthority() + "/console?forgot=1";
          }
        } catch (RuntimeException ignored) {
          // Fall through to the relative link below.
        }
      }
    }
    return "/console?forgot=1";
  }

  private static String escape(String value) {
    return value
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("\"", "&quot;")
        .replace("'", "&#39;");
  }
}
