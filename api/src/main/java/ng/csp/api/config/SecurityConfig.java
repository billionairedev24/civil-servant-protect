package ng.csp.api.config;

import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.JWTParser;
import java.util.List;
import ng.csp.api.identity.TokenRoles;
import ng.csp.api.identity.authserver.AuthServerProperties;
import ng.csp.api.crypto.KeyVault;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.OAuth2AuthorizationServerConfiguration;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

/**
 * Two ways in, on purpose.
 *
 * <p>Console roles authenticate via OIDC (embedded Spring Authorization Server in demo monolith
 * mode, or an external issuer once detached). Members verify with a one-time code inside the
 * joining flow ({@code /v1/joining}) and hold a short-lived session this service mints itself,
 * bound to one member, with no refresh token — and a relative claiming on a member who has died
 * verifies the same way through {@code /v1/auth/kin}. A finance officer has an MDA account; a
 * civil servant on a phone has a phone number and nothing else, and forcing either through the
 * other's mechanism makes it worse for them.
 *
 * <p>Both arrive as bearer JWTs, so one decoder dispatches on the issuer: ours are HS256/ES256
 * signed by the API, console tokens are RS256 signed by the authorization server.
 */
@Configuration
@EnableMethodSecurity
public class SecurityConfig {

  private static final Logger log = LoggerFactory.getLogger(SecurityConfig.class);

  private final CspProperties props;
  private final KeyVault keys;
  private final String externalIssuer;
  private final ObjectProvider<JWKSource<SecurityContext>> authServerJwkSource;
  private final ObjectProvider<AuthServerProperties> authServerProps;

  public SecurityConfig(
      CspProperties props,
      KeyVault keys,
      @Value("${csp.oidc.issuer-uri:}") String externalIssuer,
      ObjectProvider<JWKSource<SecurityContext>> authServerJwkSource,
      ObjectProvider<AuthServerProperties> authServerProps) {
    this.props = props;
    this.keys = keys;
    this.externalIssuer = externalIssuer;
    this.authServerJwkSource = authServerJwkSource;
    this.authServerProps = authServerProps;
  }

  @Bean
  @Order(3)
  SecurityFilterChain api(HttpSecurity http) throws Exception {
    return http
        // No cookies, no sessions, no browser form posts — so CSRF has nothing
        // to protect. Every call carries a bearer token or it is anonymous.
        .csrf(csrf -> csrf.disable())
        .cors(cors -> cors.configurationSource(corsSource()))
        .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .authorizeHttpRequests(
            auth ->
                auth.requestMatchers("/actuator/health/**", "/actuator/info", "/actuator/prometheus")
                    .permitAll()
                    /*
                     * Joining cannot require being signed in: a worker who has
                     * not joined yet has no session, by definition. Only the
                     * first three steps are public — identify, the code, and
                     * the verification itself. From the consent step on, the
                     * short-lived verification session binds the caller to
                     * the resolved member, and the service refuses a token
                     * for anybody else. The kin door is public for the same
                     * reason: a relative has no session until they verify.
                     *
                     * The code is sent only to a phone the source record
                     * holds, and the joining id is an unguessable UUID, so
                     * identifying alone grants nothing.
                     */
                    .requestMatchers(
                        HttpMethod.POST,
                        "/v1/joining/identify",
                        "/v1/joining/*/code",
                        "/v1/joining/*/verify",
                        "/v1/auth/kin/otp",
                        "/v1/auth/kin/verify",
                        /*
                         * The officer forgot-password flow is public for the same reason
                         * the kin door is: an officer who forgot their password has no
                         * session until they reset it. The endpoints answer identically
                         * for unknown usernames, and the reset code is single-use,
                         * five minutes, three attempts.
                         */
                        "/v1/auth/officer/password/forgot",
                        "/v1/auth/officer/password/reset")
                    .permitAll()
                    /*
                     * Resuming a joining needs its status before there is a session to show for
                     * it — same bearer as the code step, the joining id itself, and a pure read
                     * that creates no session. Single-segment only: it reaches
                     * GET /v1/joining/{joiningId} and nothing deeper, so the consent preview
                     * and the consent read-back stay behind the verification session.
                     */
                    .requestMatchers(HttpMethod.GET, "/v1/joining/*")
                    .permitAll()
                    /*
                     * The demo outbox is public for the same reason the joining steps are: the
                     * presenter reads a one-time code before any session exists. The controller
                     * itself refuses with a 404 unless the seed/demo profile is active and the
                     * mock integrations are in use — the permit here only lets the request reach
                     * that gate, and in a production deployment the gate can never open.
                     */
                    .requestMatchers(HttpMethod.GET, "/v1/demo/outbox")
                    .permitAll()
                    /*
                     * A public key is public. The point of publishing it is that
                     * no service has to be handed one out of band.
                     *
                     * The roll-file key is here for a stronger version of the
                     * same reason: a signature that can only be verified by
                     * somebody with an account in this system is a signature
                     * that mostly cannot be verified, and an auditor checking
                     * what a payroll sent should not need to ask us for
                     * anything.
                     */
                    .requestMatchers(HttpMethod.GET, "/v1/auth/jwks", "/v1/roll-files/public-key")
                    .permitAll()
                    /*
                     * The benefit schedule is a price list.
                     *
                     * Every screen that says what a tier pays out reads it, and
                     * some of them are read before anybody has signed in — the
                     * enrolment screens an officer works through, the public
                     * pages. Behind a token it 401s and each screen quietly
                     * falls back to its own copy of the figures, which is the
                     * arrangement that let the app and the API disagree about
                     * what a family is owed in the first place.
                     */
                    .requestMatchers(HttpMethod.GET, "/v1/products/schedule")
                    .permitAll()
                    .requestMatchers("/v3/api-docs/**", "/swagger-ui/**", "/swagger-ui.html")
                    .permitAll()
                    /*
                     * The development stand-in for a presigned upload URL.
                     *
                     * Open for the same reason a presigned URL is: the thing
                     * being presented is the URL itself, which this service
                     * issued a moment earlier to an authenticated reporter and
                     * which contains an unguessable key. LocalEvidenceController
                     * exists only when csp.evidence.mode is 'local', and the
                     * prod profile refuses to start on that mode — so in a real
                     * deployment this matcher has no handler behind it and
                     * uploads never touch this service at all.
                     */
                    .requestMatchers(HttpMethod.PUT, "/v1/evidence/**")
                    .permitAll()
                    /*
                     * When the Vite bundle is packaged into classpath:/static/, GET requests for
                     * HTML SPA routes and hashed assets must load before the member/console JS
                     * acquires any token. API endpoints under /v1/** remain fail-closed below.
                     */
                    .requestMatchers(
                        req -> {
                          if (!HttpMethod.GET.matches(req.getMethod())) {
                            return false;
                          }
                          var path = req.getServletPath();
                          return !path.startsWith("/v1/")
                              && !path.equals("/v1")
                              && !path.startsWith("/actuator/")
                              && !path.startsWith("/oauth2/")
                              && !path.startsWith("/.well-known/");
                        })
                    .permitAll()
                    .anyRequest()
                    .authenticated())
        .oauth2ResourceServer(
            oauth -> oauth.jwt(jwt -> jwt.decoder(dispatchingDecoder()).jwtAuthenticationConverter(converter())))
        .build();
  }

  /**
   * One decoder, two issuers.
   *
   * <p>Dispatching on the unverified issuer claim is safe because it only picks which verifier runs;
   * the token still has to pass that verifier's signature check. Choosing by trying both in turn
   * would work too, and would log a spurious failure for every console request.
   */
  @Bean
  JwtDecoder dispatchingDecoder() {
    var ours = memberTokenDecoder();
    var embeddedJwk = authServerJwkSource.getIfAvailable();
    var embeddedProps = authServerProps.getIfAvailable();
    JwtDecoder embedded =
        embeddedJwk == null ? null : OAuth2AuthorizationServerConfiguration.jwtDecoder(embeddedJwk);

    String trimmedExternal = externalIssuer == null ? "" : externalIssuer.trim();
    boolean pointsToEmbedded =
        embeddedProps != null && trimmedExternal.equals(embeddedProps.issuerUri());
    JwtDecoder external =
        trimmedExternal.isEmpty() || pointsToEmbedded
            ? null
            : NimbusJwtDecoder.withIssuerLocation(trimmedExternal).build();

    JwtDecoder consoleDecoder = external != null ? external : embedded;
    if (consoleDecoder == null) {
      log.warn(
          "No OIDC issuer or embedded authorization server configured — console sign-in is "
              + "unavailable and only member tokens will be accepted.");
      return ours;
    }

    return token -> {
      String issuer;
      try {
        var claims = JWTParser.parse(token).getJWTClaimsSet();
        issuer = claims.getIssuer();
      } catch (Exception e) {
        throw new JwtException("Malformed token", e);
      }
      if (props.tokenIssuer().equals(issuer)) {
        return ours.decode(token);
      }
      if (embedded != null && embeddedProps != null && embeddedProps.issuerUri().equals(issuer)) {
        return embedded.decode(token);
      }
      return consoleDecoder.decode(token);
    };
  }

  /** The tokens this service mints, under whichever key signed them. See TokenKeys. */
  private JwtDecoder memberTokenDecoder() {
    return ng.csp.api.crypto.TokenKeys.decoder(keys.verifying());
  }

  /**
   * Turns whichever token arrived into one authority per permission, so rules read as capabilities
   * rather than as role names.
   */
  private JwtAuthenticationConverter converter() {
    var converter = new JwtAuthenticationConverter();
    converter.setJwtGrantedAuthoritiesConverter(
        jwt -> {
          var role = TokenRoles.of(jwt, props.tokenIssuer());
          if (role == null) {
            return List.of();
          }
          return role.authorities().stream()
              .map(SimpleGrantedAuthority::new)
              .map(a -> (GrantedAuthority) a)
              .toList();
        });
    return converter;
  }

  /**
   * Who may call this API from a browser.
   *
   * <p>All three frontends are served from different hosts than the API — the spec puts the member
   * web, the console and this service behind separate names — so every call a browser makes is
   * cross-origin and none of them work without this. It is an allowlist, not a wildcard: a token
   * that unlocks a payroll's roster must not be usable from any page that asks.
   *
   * <p>Patterns rather than exact origins, because an exact origin has to name the port, and local
   * work does not have one port. {@code npm run dev} serves 5173, {@code npm run preview} serves
   * 4173, and the browser tests take whatever is free. The default below covers loopback on any
   * port and nothing else; {@code CORS_ORIGINS} replaces it with the real names in deployment,
   * where an exact origin is still an exact origin.
   *
   * <p>Credentials stay off. Tokens travel in the Authorization header, so nothing here should ever
   * be allowed to ride along on a cookie.
   */
  @Bean
  CorsConfigurationSource corsSource() {
    var config = new CorsConfiguration();
    config.setAllowedOriginPatterns(props.corsOrigins());
    config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
    config.setAllowedHeaders(List.of("Authorization", "Content-Type"));
    /*
     * The one response header a browser is allowed to read.
     *
     * Without it an export downloads as "remittances.csv" rather than
     * "remittances-2026-08.csv", because a cross-origin script cannot see
     * Content-Disposition unless it is exposed — and a folder of files named
     * after their report and not their month is how the wrong one is sent to an
     * auditor.
     */
    config.setExposedHeaders(List.of("Content-Disposition"));
    config.setAllowCredentials(false);
    config.setMaxAge(3600L);
    var source = new UrlBasedCorsConfigurationSource();
    source.registerCorsConfiguration("/**", config);
    return source;
  }
}
