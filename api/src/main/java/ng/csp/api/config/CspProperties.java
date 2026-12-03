package ng.csp.api.config;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/**
 * Configuration, validated at startup.
 *
 * <p>A missing or malformed value stops the context here with a readable message rather than
 * surfacing as a confusing 500 on the first request that needs it. That matters most in Kubernetes,
 * where a pod that starts and then fails every request looks healthy to everything except the people
 * using it.
 */
@Validated
@ConfigurationProperties(prefix = "csp")
public record CspProperties(
    @NotBlank
        @Size(min = 32, message = "csp.jwt-secret must be at least 32 characters")
        String jwtSecret,
    Duration verificationSessionTtl,
    List<String> corsOrigins,
    /**
     * Issuer for the tokens this service mints.
     *
     * <p>Must be a URL: Spring converts the {@code iss} claim to one while decoding, and a bare word
     * fails conversion and comes back as a flat 401 with nothing in the log to explain it. OIDC
     * requires a URL issuer in any case.
     */
    String tokenIssuer,
    Integrations integrations,
    Evidence evidence,
    @Valid Otp otp) {

  public CspProperties {
    // A member verification session (Appendix B.1): minutes, bound to one
    // member, no refresh token. Ten minutes is long enough to read the
    // consent screen and short enough that a phone left on a desk stops
    // being a session on its own.
    verificationSessionTtl =
        verificationSessionTtl == null ? Duration.ofMinutes(10) : verificationSessionTtl;
    corsOrigins =
        corsOrigins == null || corsOrigins.isEmpty()
            ? List.of("http://localhost:[*]", "http://127.0.0.1:[*]")
            : corsOrigins;
    tokenIssuer = tokenIssuer == null || tokenIssuer.isBlank() ? "https://member-auth.csp.local" : tokenIssuer;
    integrations =
        integrations == null ? new Integrations("mock", null, null, null, null, null) : integrations;
    evidence =
        evidence == null
            ? new Evidence("local", null, null, null, null, null, null, null)
            : evidence;
    otp = otp == null ? new Otp(false, null, "memory") : otp;
  }

  /**
   * Where the external systems live, and whether we are really calling them.
   *
   * <p>{@code mock} is the default because a working checkout should be a working system: a
   * developer with Postgres and Redis can enrol, verify and pay a benefit case without an account at an
   * SMS aggregator — and the demo runs against the CSV files in {@code demo/fixtures/}, so what
   * it shows is the demo's own data. {@code stub} answers from rules instead of files, and is
   * what the tests use. Both are refused under the {@code prod} profile — see {@link
   * ProductionSafetyCheck} — because a production deploy that silently stops sending SMS is a
   * scheme whose members are never told anything.
   *
   * @param fixturesDir where the mock adapters read the demo CSV files from. Blank means the
   *     checkout layout decides — see MockIntegrations.
   */
  public record Integrations(
      @Pattern(
              regexp = "stub|http|mock",
              message = "csp.integrations.mode is 'stub', 'http' or 'mock'")
          String mode,
      String fixturesDir,
      String nimcUrl,
      String commsUrl,
      String commsSender,
      String payoutUrl) {
    public boolean isStubbed() {
      return !"http".equals(mode);
    }
  }

  /**
   * Where a death certificate is kept.
   *
   * <p>{@code local} writes to a directory so the benefit-case path works on a laptop with nothing
   * installed; {@code s3} is any S3-compatible store — MinIO in Abuja, Ceph, a provider's own —
   * because the spec's hosting argument is that this can move, and code written against one vendor's
   * API cannot. {@code local} is refused under the prod profile: see {@link ProductionSafetyCheck}.
   *
   * @param baseUrl this service's own address, which {@code local} hands back as the upload URL. It
   *     has to be the address the browser can reach, not the one the container knows itself by.
   */
  public record Evidence(
      @Pattern(regexp = "local|s3", message = "csp.evidence.mode is 'local' or 's3'") String mode,
      String root,
      String baseUrl,
      String endpoint,
      String region,
      String bucket,
      String accessKey,
      String secretKey) {

    public Evidence {
      mode = mode == null || mode.isBlank() ? "local" : mode;
      root = root == null || root.isBlank() ? "./var/evidence" : root;
      baseUrl =
          "same-origin".equalsIgnoreCase(baseUrl == null ? "" : baseUrl.trim())
              ? ""
              : (baseUrl == null || baseUrl.isBlank() ? "http://localhost:8080" : baseUrl);
      region = region == null || region.isBlank() ? "us-east-1" : region;
    }

    public boolean isLocal() {
      return !"s3".equals(mode);
    }
  }

  /**
   * With no SMS provider wired up, the demo needs a way in.
   *
   * <p>{@code echo} returns the code in the response and {@code fixedCode} pins it. Both are refused
   * when the {@code prod} profile is active — see {@link ProductionSafetyCheck}, which stops the
   * context rather than trusting a deploy to have unset them.
   */
  public record Otp(
      boolean echo,
      @Pattern(regexp = "^\\d{6}$") String fixedCode,
      @Pattern(regexp = "memory|redis", message = "csp.otp.store is 'memory' or 'redis'")
          String store) {

    /*
     * An empty value means unset.
     *
     * `OTP_FIXED_CODE: ""` is what a Helm values file or a Kubernetes env block
     * produces for a variable somebody chose not to set, and it arrives here as
     * an empty string rather than as null. Treated literally it fails the
     * six-digit pattern — so the context would not start at all — and if it got
     * past that, `fixedCode != null` would read an unset variable as a pinned
     * code and refuse a perfectly good production deploy.
     *
     * <p>The literal string {@code "#{null}"} means unset too: it is what a
     * {@code ${OTP_FIXED_CODE:#{null}}} placeholder default resolves to, and
     * it once reached here and was minted as a code no member could ever type
     * — the outbox read "Your Civil Servant Protect code is #{null}". Treat
     * it as unset here so a stale default can never do that again, even
     * though application.yml now defaults to empty.
     */
    public Otp {
      fixedCode =
          fixedCode == null || fixedCode.isBlank() || "#{null}".equals(fixedCode.trim())
              ? null
              : fixedCode;
      store = store == null || store.isBlank() ? "memory" : store;
    }

    public boolean isRelaxed() {
      return echo || fixedCode != null;
    }

    public boolean usesMemory() {
      return !"redis".equals(store);
    }
  }
}
