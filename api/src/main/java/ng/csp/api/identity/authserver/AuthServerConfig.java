package ng.csp.api.identity.authserver;

import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.proc.SecurityContext;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.OAuth2AuthorizationServerConfiguration;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.oidc.OidcScopes;
import org.springframework.security.oauth2.server.authorization.OAuth2TokenType;
import org.springframework.security.oauth2.server.authorization.client.InMemoryRegisteredClientRepository;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;
import org.springframework.security.oauth2.server.authorization.settings.AuthorizationServerSettings;
import org.springframework.security.oauth2.server.authorization.settings.ClientSettings;
import org.springframework.security.oauth2.server.authorization.settings.TokenSettings;
import org.springframework.security.oauth2.server.authorization.token.JwtEncodingContext;
import org.springframework.security.oauth2.server.authorization.token.OAuth2TokenCustomizer;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.authentication.LoginUrlAuthenticationEntryPoint;
import org.springframework.security.web.util.matcher.MediaTypeRequestMatcher;
import org.springframework.web.cors.CorsConfigurationSource;

/**
 * Embedded Spring Authorization Server for console OIDC sign-in (Authorization Code + PKCE).
 *
 * <p>Kept self-contained in {@code ng.csp.api.identity.authserver} so it can be detached into a separate
 * service later without changing the frontend PKCE client or the resource server's JWT claim mapping.
 */
@Configuration
@EnableConfigurationProperties(AuthServerProperties.class)
@ConditionalOnProperty(name = "csp.auth-server.enabled", havingValue = "true", matchIfMissing = true)
public class AuthServerConfig {

  @Bean
  @Order(1)
  SecurityFilterChain authorizationServerSecurityFilterChain(
      HttpSecurity http,
      CorsConfigurationSource corsSource,
      JWKSource<SecurityContext> authServerJwkSource)
      throws Exception {
    return http.oauth2AuthorizationServer(
            authorizationServer -> {
              http.securityMatcher(authorizationServer.getEndpointsMatcher());
              authorizationServer.oidc(Customizer.withDefaults());
            })
        .cors(cors -> cors.configurationSource(corsSource))
        .authorizeHttpRequests(authorize -> authorize.anyRequest().authenticated())
        .oauth2ResourceServer(
            oauth2 ->
                oauth2.jwt(
                    jwt ->
                        jwt.decoder(
                            OAuth2AuthorizationServerConfiguration.jwtDecoder(
                                authServerJwkSource))))
        .exceptionHandling(
            exceptions ->
                exceptions.defaultAuthenticationEntryPointFor(
                    new LoginUrlAuthenticationEntryPoint("/login"),
                    new MediaTypeRequestMatcher(MediaType.TEXT_HTML)))
        // `prompt=login` is honoured by PromptLoginReauthenticationFilter, not by Spring
        // Authorization Server itself: without it, a `prompt=login` authorize request against
        // a still-alive server session mints a code with no password, so the console sign-in
        // after a refresh sailed straight back in. The filter runs before the authorization
        // endpoint, so the endpoint only ever sees a principal that has just logged in.
        //
        // Anchored on AuthorizationFilter, not on OAuth2AuthorizationEndpointFilter:
        // the endpoint filter has no registered order in FilterOrderRegistration
        // (spring-security-config 7.1.1), so addFilterBefore on it throws
        // IllegalArgumentException at startup and the deploy fails before the health
        // check (4f82d4f). AuthorizationFilter does have a registered order, and the
        // authorization-server configurer registers the endpoint filter immediately
        // after it (OAuth2AuthorizationEndpointConfigurer, SAS 7.1.1), so this filter
        // sits directly upstream of the endpoint: once it drops a stale
        // authentication, AuthorizationFilter's anyRequest().authenticated() rule
        // sends the browser to /login through the usual entry point.
        .addFilterBefore(new PromptLoginReauthenticationFilter(), AuthorizationFilter.class)
        .build();
  }

  @Bean
  @Order(2)
  SecurityFilterChain authServerLoginSecurityFilterChain(HttpSecurity http) throws Exception {
    return http.securityMatcher("/login", "/logout")
        .authorizeHttpRequests(authorize -> authorize.anyRequest().permitAll())
        .formLogin(form -> form.loginPage("/login").permitAll())
        .logout(logout -> logout.logoutUrl("/logout"))
        .build();
  }

  @Bean
  PasswordEncoder authServerPasswordEncoder() {
    return PasswordEncoderFactories.createDelegatingPasswordEncoder();
  }

  @Bean
  UserDetailsService authServerUsers(
      PasswordEncoder encoder, AuthServerProperties props, JdbcClient db) {
    return username ->
        props.findByUsername(username)
            .map(
                u -> {
                  /*
                   * A password set through the console overrides the configured
                   * one while it stands: the hash in users.password_hash is
                   * what the officer chose, the configured password is what
                   * the operator set. Both are in the delegating encoder's
                   * format ({bcrypt}…), so the same encoder verifies either
                   * — the lookup below only picks which stored value to check
                   * against, it never re-hashes or compares plaintext.
                   */
                  var storedHash =
                      db.sql(
                              """
                              SELECT password_hash FROM users
                               WHERE oidc_subject = :s AND disabled_at IS NULL
                              """)
                          .param("s", u.subject())
                          .query(String.class)
                          .optional()
                          .orElse(null);
                  var password =
                      storedHash != null && !storedHash.isBlank()
                          ? storedHash
                          : encoder.encode(u.password());
                  return User.withUsername(u.username())
                      .password(password)
                      .roles(u.role())
                      .build();
                })
            .orElseThrow(() -> new UsernameNotFoundException("Unknown console user: " + username));
  }

  @Bean
  RegisteredClientRepository registeredClientRepository(AuthServerProperties props) {
    var builder =
        RegisteredClient.withId("csp-console-client")
            .clientId(props.clientId())
            .clientAuthenticationMethod(ClientAuthenticationMethod.NONE)
            .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
            .authorizationGrantType(AuthorizationGrantType.REFRESH_TOKEN)
            .scope(OidcScopes.OPENID)
            .scope(OidcScopes.PROFILE)
            .scope(OidcScopes.EMAIL)
            .clientSettings(
                ClientSettings.builder()
                    .requireProofKey(true)
                    .requireAuthorizationConsent(false)
                    .build())
            .tokenSettings(
                TokenSettings.builder()
                    .accessTokenTimeToLive(Duration.ofMinutes(20))
                    .refreshTokenTimeToLive(Duration.ofHours(8))
                    .build());
    props.redirectUris().forEach(builder::redirectUri);
    props.postLogoutRedirectUris().forEach(builder::postLogoutRedirectUri);
    addPublicOriginUris(builder, System.getenv("CSP_PUBLIC_URL"));
    addPublicOriginUris(builder, System.getenv("RENDER_EXTERNAL_URL"));
    var flyApp = System.getenv("FLY_APP_NAME");
    if (flyApp != null && !flyApp.isBlank()) {
      addPublicOriginUris(builder, "https://" + flyApp.trim() + ".fly.dev");
    }
    return new InMemoryRegisteredClientRepository(builder.build());
  }

  private static void addPublicOriginUris(RegisteredClient.Builder builder, String origin) {
    if (origin == null || origin.isBlank()) {
      return;
    }
    var base = origin.trim().replaceAll("/+$", "");
    builder.redirectUri(base + "/console/signed-in");
    builder.postLogoutRedirectUri(base + "/console");
  }

  @Bean
  JWKSource<SecurityContext> authServerJwkSource() {
    try {
      var generator = KeyPairGenerator.getInstance("RSA");
      generator.initialize(2048);
      var keyPair = generator.generateKeyPair();
      var rsaKey =
          new RSAKey.Builder((RSAPublicKey) keyPair.getPublic())
              .privateKey((RSAPrivateKey) keyPair.getPrivate())
              .keyID(UUID.randomUUID().toString())
              .build();
      return new ImmutableJWKSet<>(new JWKSet(rsaKey));
    } catch (Exception e) {
      throw new IllegalStateException("Failed to generate RSA signing key", e);
    }
  }

  @Bean
  AuthorizationServerSettings authorizationServerSettings(AuthServerProperties props) {
    var builder = AuthorizationServerSettings.builder();
    if (!"auto".equalsIgnoreCase(props.issuerUri())) {
      builder.issuer(props.issuerUri());
    }
    return builder.build();
  }

  /**
   * Stamps the console user's {@code sub} UUID, role claims, and {@code sponsor_ref} onto access
   * and ID tokens so the resource server resolves them identically to a detached OIDC provider.
   */
  @Bean
  OAuth2TokenCustomizer<JwtEncodingContext> consoleTokenCustomizer(AuthServerProperties props) {
    return context -> {
      var tokenType = context.getTokenType().getValue();
      if (!OAuth2TokenType.ACCESS_TOKEN.getValue().equals(tokenType)
          && !"id_token".equals(tokenType)) {
        return;
      }
      var user = props.findByUsername(context.getPrincipal().getName()).orElse(null);
      if (user == null) {
        return;
      }
      context
          .getClaims()
          .subject(user.subject())
          .claim("preferred_username", user.username())
          .claim("name", user.fullName())
          .claim("email", user.email())
          .claim("roles", List.of(user.role()))
          .claim("realm_access", Map.of("roles", List.of(user.role())));
      if (user.sponsorRef() != null) {
        context.getClaims().claim("sponsor_ref", user.sponsorRef());
      }
    };
  }
}
