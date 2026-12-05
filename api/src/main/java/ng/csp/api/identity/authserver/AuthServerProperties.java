package ng.csp.api.identity.authserver;

import java.util.List;
import java.util.Optional;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Configuration for the embedded Spring Authorization Server used by the sponsor console.
 *
 * <p>Isolated in {@code ng.csp.api.identity.authserver} so it can run inside the API monolith for demos
 * and detach into a standalone service later by setting {@code csp.auth-server.enabled=false} and
 * pointing {@code csp.oidc.issuer-uri} at the external issuer.
 */
@ConfigurationProperties("csp.auth-server")
public record AuthServerProperties(
    @DefaultValue("true") boolean enabled,
    String issuerUri,
    String clientId,
    List<String> redirectUris,
    List<String> postLogoutRedirectUris,
    List<ConsoleUser> consoleUsers) {

  /**
   * One console account, supplied by the operator — never committed.
   *
   * <p>Bound from the environment, one account per index: {@code
   * CSP_AUTH_SERVER_CONSOLE_USERS_0_USERNAME}, {@code _PASSWORD}, {@code _SUBJECT}, {@code _ROLE},
   * {@code _FULL_NAME}, {@code _EMAIL}, {@code _SPONSOR_REF}. The password comes from the secret
   * store and is held only in memory; it is BCrypt-hashed when the account is looked up, never
   * written down. The subject is the {@code sub} the token carries, so it must match the seeded
   * {@code users.oidc_subject} for the account to land on a seeded officer — see DemoSeed. With no
   * accounts configured, console sign-in has no valid sign-in.
   */
  public record ConsoleUser(
      String subject,
      String username,
      String password,
      String fullName,
      String email,
      String role,
      String sponsorRef) {}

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
    if (consoleUsers == null) {
      consoleUsers = List.of();
    }
  }

  public Optional<ConsoleUser> findByUsername(String username) {
    if (username == null) {
      return Optional.empty();
    }
    return consoleUsers.stream().filter(u -> username.equals(u.username())).findFirst();
  }

  public Optional<ConsoleUser> findBySubject(String subject) {
    if (subject == null) {
      return Optional.empty();
    }
    return consoleUsers.stream().filter(u -> subject.equals(u.subject())).findFirst();
  }
}
