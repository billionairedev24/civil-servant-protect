package ng.csp.api.identity.authserver;

import jakarta.servlet.http.HttpServletRequest;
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
            .alert { padding: 10px 12px; border-radius: 8px; font-size: 13px; margin-bottom: 12px; }
            .err { background: #FBEFEA; border: 1px solid #E2B3A3; color: #7C2B14; }
            .ok { background: #E8F1EC; border: 1px solid #A9C5B6; color: #03502A; }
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
          </main>
        </body>
        </html>
        """.formatted(banner, csrfField);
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
