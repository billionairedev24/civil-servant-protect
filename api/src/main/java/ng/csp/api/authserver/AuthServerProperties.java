package ng.csp.api.authserver;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Configuration for the embedded Spring Authorization Server used by the sponsor console.
 *
 * <p>Isolated in {@code ng.csp.api.authserver} so it can run inside the API monolith for demos
 * and detach into a standalone service later by setting {@code csp.auth-server.enabled=false} and
 * pointing {@code csp.oidc.issuer-uri} at the external issuer.
 */
@ConfigurationProperties("csp.auth-server")
public record AuthServerProperties(
    @DefaultValue("true") boolean enabled,
    String issuerUri,
    String clientId,
    List<String> redirectUris,
    List<String> postLogoutRedirectUris) {

  public AuthServerProperties {
    if (issuerUri == null || issuerUri.isBlank()) {
      issuerUri = "http://localhost:8080";
    }
    if (clientId == null || clientId.isBlank()) {
      clientId = "csp-console";
    }
    if (redirectUris == null || redirectUris.isEmpty()) {
      redirectUris =
          List.of(
              "http://localhost:5173/console/signed-in",
              "http://localhost:5174/console/signed-in",
              "http://127.0.0.1:5173/console/signed-in");
    }
    if (postLogoutRedirectUris == null || postLogoutRedirectUris.isEmpty()) {
      postLogoutRedirectUris =
          List.of("http://localhost:5173/console", "http://localhost:5174/console");
    }
  }
}
