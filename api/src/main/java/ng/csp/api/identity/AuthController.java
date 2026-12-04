package ng.csp.api.identity;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import ng.csp.api.identity.api.AuthService;
import ng.csp.api.identity.api.TokenService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Verification, not sign-in.
 *
 * <p>Members never sign in: they verify with a one-time code inside the
 * joining flow ({@code /v1/joining}) and hold a short-lived session bound to
 * one member, with no refresh token (Appendix B.1). The only verification
 * door left here is the relative's: somebody reporting a member who has
 * died, verified against the member's CSP-ID and a phone number already named
 * on that member's record. Console roles come through the authorization
 * server instead — see {@link ng.csp.api.config.SecurityConfig}.
 */
@RestController
@RequestMapping("/v1")
public class AuthController {

  private final AuthService auth;
  private final TokenService tokens;

  public AuthController(AuthService auth, TokenService tokens) {
    this.auth = auth;
    this.tokens = tokens;
  }

  public record OtpResponse(UUID challengeId, long expiresIn, String devCode) {}

  public record VerifyRequest(
      @NotNull UUID challengeId,
      @NotBlank @Pattern(regexp = "^\\d{6}$", message = "The code is six digits") String code) {}

  /**
   * A verification session: an access token, an expiry, and the member it is
   * bound to. No refresh token — when it expires, the holder verifies again.
   */
  public record VerificationResponse(
      String accessToken, long expiresIn, String role, UUID memberId, UUID sponsorId) {}

  public record KinOtpRequest(
      @NotBlank @Size(min = 6, max = 24) String cspId,
      @NotBlank @Size(min = 7, max = 20) String msisdn) {}

  /**
   * The relative's door: somebody reporting a member who has died.
   *
   * <p>Separate from the joining flow rather than a flag on it, because it verifies a different
   * person against different facts and issues a session that sees different things. A branch
   * inside one endpoint is how the wrong one gets issued.
   */
  @PostMapping("/auth/kin/otp")
  public OtpResponse kinOtp(@Valid @RequestBody KinOtpRequest body) {
    var challenge = auth.startKinChallenge(body.cspId(), body.msisdn());
    return new OtpResponse(challenge.challengeId(), challenge.expiresIn(), challenge.devCode());
  }

  @PostMapping("/auth/kin/verify")
  public VerificationResponse kinVerify(@Valid @RequestBody VerifyRequest body) {
    var session = auth.verifyKin(body.challengeId(), body.code());
    var issued = tokens.issueVerification(session);
    return new VerificationResponse(
        issued.accessToken(),
        issued.expiresIn(),
        session.role().wire(),
        session.memberId(),
        session.sponsorId());
  }

  public record SessionResponse(
      UUID userId,
      String name,
      String email,
      String role,
      String roleLabel,
      List<String> permissions,
      UUID memberId,
      UUID sponsorId) {}

  /**
   * Who am I — what every surface calls on load to paint its chrome.
   *
   * <p>A member verification session has no user row, so the name comes from
   * the member record; a console session reads it from the administrator's
   * row. Either way the permissions are what the shell greys buttons with.
   */
  @GetMapping("/auth/session")
  public SessionResponse session(SessionUser session) {
    String name;
    String email = null;
    if (session.memberId() != null) {
      name = auth.memberDisplayName(session.memberId()).orElse(null);
    } else {
      var profile = auth.profileOf(session.userId()).orElse(new AuthService.Profile(null, null));
      name = profile.name();
      email = profile.email();
    }
    return new SessionResponse(
        session.userId(),
        name,
        email,
        session.role().wire(),
        session.role().label(),
        // The console greys out what a role cannot do rather than hiding it, so
        // it needs the list rather than inferring from the role name.
        session.role().permissions().stream().map(Enum::name).sorted().toList(),
        session.memberId(),
        session.sponsorId());
  }
}
